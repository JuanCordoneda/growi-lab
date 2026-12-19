import 'reflect-metadata';
import {
  Controller, Module, Post, Get, Body, Param, HttpCode, BadRequestException,
  NotFoundException, ConflictException, Headers, ServiceUnavailableException
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import { connection, queueName, Draft, Result } from './shared';

// Crea la conexión de BullMQ con Redis para agregar y consultar trabajos.
const queue = new Queue<Draft, Result>(queueName, {
  connection: { ...connection, maxRetriesPerRequest: 1, connectTimeout: 2500 },
  skipWaitingForReady: true,
  defaultJobOptions: {
    // BullMQ permite hasta 3 intentos de procesamiento, con espera creciente tras cada fallo.
    attempts: 3, backoff: { type: 'exponential', delay: 1000 },
    // Conserva trabajos completados o fallidos hasta 24 horas, con un máximo de 500 de cada tipo.
    removeOnComplete: { age: 86400, count: 500 }, removeOnFail: { age: 86400, count: 500 }
  }
});

// Registra errores de conexión o comunicación de la cola con Redis.
queue.on('error', e => console.error('Redis', e.message));

// Prefijo común de las rutas de este controlador: /drafts.
@Controller('drafts')
class DraftController {
  // Recibe POST /drafts y acepta la solicitud para procesarla en segundo plano.
  @Post()
  @HttpCode(202)
  // Ejemplo de petición:
  // POST /drafts
  // Idempotency-Key: intento-123
  // {"topic":"reservas","tone":"neutral"}
  // NestJS pasa la cabecera a key y el JSON del cuerpo a data.
  // Partial<Draft> permite que TypeScript considere opcionales los campos del cuerpo;
  // la validación de abajo comprueba que los datos requeridos estén presentes.
  async submitDraftForProcessing(@Headers('idempotency-key') key: string, @Body() data: Partial<Draft>) {
    // Acepta topic solo si es texto y elimina espacios al inicio y al final.
    const topic = typeof data?.topic === 'string' ? data.topic.trim() : '';

    // Rechaza la solicitud si falta la clave, su formato no es válido,
    // el tema está vacío o supera 400 caracteres, o el tono no está permitido.
    if (!key || !/^[a-zA-Z0-9_-]{1,80}$/.test(key) || !topic || topic.length > 400 ||
      (data.tone !== 'cercano' && data.tone !== 'neutral')) {
      // NestJS convierte esta excepción en una respuesta HTTP 400 Bad Request.
      throw new BadRequestException('Revisá Idempotency-Key, topic (1–400) y tone (neutral o cercano)');
    }

    // Genera siempre el mismo ID para la misma clave de idempotencia.
    const jobId = createHash('sha256').update(key).digest('hex');

    // Pide a BullMQ guardar el trabajo en Redis. 'draft' es el tipo de trabajo;
    // topic y tone son sus datos; jobId identifica el trabajo en la cola.
    // await espera la respuesta de Redis. Esta función queda esperando,
    // mientras Node puede atender otras solicitudes.
    await queue.add('draft', { topic, tone: data.tone }, { jobId });

    // Busca el trabajo por su ID. Si la clave ya se usó y el trabajo sigue retenido,
    // BullMQ puede devolver el trabajo que ya existía.
    const original = await queue.getJob(jobId);

    // Si no se encuentra el trabajo, responde HTTP 503 Service Unavailable.
    if (!original) throw new ServiceUnavailableException();

    // La misma clave debe usarse con los mismos datos. Si cambian, responde HTTP 409 Conflict.
    if (original.data.topic !== topic || original.data.tone !== data.tone)
      throw new ConflictException('La clave ya identifica otro pedido');

    // Devuelve HTTP 202 con el ID y la ruta para consultar el estado más tarde.
    // Ejemplo de respuesta JSON: {"id":"<jobId>","statusUrl":"/drafts/<jobId>"}
    return { id: jobId, statusUrl: '/drafts/' + jobId };
  }

  // Recibe GET /drafts/:id para consultar el estado de un trabajo.
  // @Param('id') extrae el valor de :id desde la URL y lo guarda en id.
  @Get(':id')
  async status(@Param('id') id: string) {
    // El ID generado arriba tiene 64 caracteres hexadecimales en minúscula.
    // Si la ruta no tiene ese formato, responde HTTP 404 sin consultar Redis.
    if (!/^[a-f0-9]{64}$/.test(id)) throw new NotFoundException();

    // Busca en Redis el trabajo cuyo ID coincide con el de la URL.
    const job = await queue.getJob(id);

    // Si Redis no tiene ese trabajo, responde HTTP 404 y termina esta función.
    if (!job) throw new NotFoundException();

    // Consulta el estado del trabajo, por ejemplo waiting, active, completed o failed.
    const state = await job.getState();

    // Si ya terminó o falló, vuelve a consultar el trabajo para leer sus datos finales.
    // No vuelve a procesarlo ni inicia un reintento. Si sigue activo, usa el objeto ya obtenido.
    const current = state === 'completed' || state === 'failed' ? await queue.getJob(id) : job;

    // Devuelve el ID, estado e intentos realizados. Solo incluye el resultado si completó.
    // ?. permite leer la propiedad solo si current existe; de lo contrario devuelve undefined.
    return { id, state, attempts: current?.attemptsMade, result: state === 'completed' ? current?.returnvalue : null };
  }
}

// Registra DraftController en el módulo principal de NestJS.
@Module({ controllers: [DraftController] })
class App { }

// Crea la aplicación NestJS y empieza a escuchar solicitudes HTTP en el puerto 3000.
async function main() {
  const app = await NestFactory.create(App);
  await app.listen(3000, process.env.BIND || '127.0.0.1');
}

// Inicia la aplicación al arrancar este archivo.
void main();
