import 'reflect-metadata';
import {
  Controller, Module, Post, Get, Body, Param, HttpCode, BadRequestException,
  NotFoundException, ConflictException, Headers, ServiceUnavailableException
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import { connection, queueName, Draft, Result } from './shared';

// Conecta BullMQ con Redis.
const queue = new Queue<Draft, Result>(queueName, {
  connection: { ...connection, maxRetriesPerRequest: 1, connectTimeout: 2500 },
  skipWaitingForReady: true,
  defaultJobOptions: {
    // Si falla, BullMQ lo intenta hasta 3 veces y espera más en cada intento.
    attempts: 3, backoff: { type: 'exponential', delay: 1000 },
    // Guarda hasta 500 trabajos completados o fallidos durante 24 horas.
    removeOnComplete: { age: 86400, count: 500 }, removeOnFail: { age: 86400, count: 500 }
  }
});

// Muestra errores de Redis en la consola.
queue.on('error', e => console.error('Redis', e.message));

// Las rutas de este controlador empiezan con /drafts.
@Controller('drafts')
class DraftController {
  // POST /drafts: recibe el pedido y lo deja en la cola para procesarlo después.
  @Post()
  @HttpCode(202)
  // Ejemplo de petición:
  // POST /drafts
  // Idempotency-Key: intento-123
  // {"topic":"reservas","tone":"neutral"}
  // NestJS guarda la cabecera en key y el JSON en data.
  // Partial<Draft> permite que falten campos; abajo comprobamos los necesarios.
  async submitDraftForProcessing(@Headers('idempotency-key') key: string, @Body() data: Partial<Draft>) {
    // Toma topic si es texto y le quita espacios de los extremos.
    const topic = typeof data?.topic === 'string' ? data.topic.trim() : '';

    // Rechaza pedidos sin clave válida, sin tema (máximo 400 caracteres) o con tono inválido.
    if (!key || !/^[a-zA-Z0-9_-]{1,80}$/.test(key) || !topic || topic.length > 400 ||
      (data.tone !== 'cercano' && data.tone !== 'neutral')) {
      // NestJS responde HTTP 400 (pedido inválido).
      throw new BadRequestException('Revisá Idempotency-Key, topic (1–400) y tone (neutral o cercano)');
    }

    // La misma clave siempre genera el mismo ID.
    const jobId = createHash('sha256').update(key).digest('hex');

    // Guarda el trabajo en Redis: 'draft' es su nombre y topic/tone son sus datos.
    // await espera la respuesta; Node puede atender otros pedidos mientras tanto.
    await queue.add('draft', { topic, tone: data.tone }, { jobId });

    // Busca el trabajo. Si la clave ya se usó, puede encontrar el original.
    const original = await queue.getJob(jobId);

    // Si no aparece, NestJS responde HTTP 503 (servicio no disponible).
    if (!original) throw new ServiceUnavailableException();

    // La misma clave debe usarse con los mismos datos; si cambian, responde HTTP 409.
    if (original.data.topic !== topic || original.data.tone !== data.tone)
      throw new ConflictException('La clave ya identifica otro pedido');

    // Devuelve HTTP 202 con el ID y la ruta para consultar el trabajo.
    // Ejemplo de respuesta JSON: {"id":"<jobId>","statusUrl":"/drafts/<jobId>"}
    return { id: jobId, statusUrl: '/drafts/' + jobId };
  }

  // GET /drafts/:id consulta el estado del trabajo.
  // @Param('id') toma el ID de la URL.
  @Get(':id')
  async status(@Param('id') id: string) {
    // Comprueba que el ID tenga el formato esperado; si no, responde 404.
    if (!/^[a-f0-9]{64}$/.test(id)) throw new NotFoundException();

    // Busca el trabajo en Redis.
    const job = await queue.getJob(id);

    // Si no existe, responde HTTP 404.
    if (!job) throw new NotFoundException();

    // Lee el estado: esperando, activo, completado o fallido.
    const state = await job.getState();

    // Si terminó o falló, vuelve a leer sus datos. No vuelve a procesarlo.
    const current = state === 'completed' || state === 'failed' ? await queue.getJob(id) : job;

    // Devuelve el ID, estado, intentos y, si terminó bien, el resultado.
    return { id, state, attempts: current?.attemptsMade, result: state === 'completed' ? current?.returnvalue : null };
  }
}

// Registra el controlador en el módulo principal.
@Module({ controllers: [DraftController] })
class App { }

// Crea el servidor y lo pone a escuchar en el puerto 3000.
async function main() {
  const app = await NestFactory.create(App);
  await app.listen(3000, process.env.BIND || '127.0.0.1');
}

// Inicia el servidor.
void main();
