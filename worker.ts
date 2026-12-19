// Worker procesa trabajos de BullMQ. UnrecoverableError marca errores que no deben reintentarse.
import { Worker, UnrecoverableError } from 'bullmq';

// Comparte con la API la conexión Redis, el nombre de la cola y los tipos de entrada/salida.
import { connection, queueName, Draft, Result } from './shared';

// Usa la URL configurada para FastAPI; si no existe, usa la dirección local por defecto.
const endpoint = process.env.DRAFT_URL || 'http://127.0.0.1:8000/draft';

// Se conecta a la misma cola que usa la API.
// Draft define los datos del trabajo y Result define el resultado del procesamiento.
// BullMQ toma un trabajo de Redis y se lo pasa al callback como job.
const worker = new Worker<Draft, Result>(queueName, async job => {
  // Envía los datos del trabajo a FastAPI mediante un POST.
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // job.data contiene los datos que la API puso en la cola: topic y tone.
    body: JSON.stringify(job.data),
    // Si FastAPI no responde en 30 segundos, cancela esta solicitud HTTP.
    signal: AbortSignal.timeout(30000)
  });

  // response.ok es false si el código HTTP está fuera del rango 200–299.
  if (!response.ok) {
    // Guarda el código HTTP para incluirlo en el mensaje del error.
    const error = 'FastAPI HTTP ' + response.status;

    // Los códigos menores a 500 se tratan como no reintentables,
    // excepto 408 (timeout) y 429 (demasiadas solicitudes).
    // UnrecoverableError marca el trabajo como fallido sin reintentar.
    if (response.status < 500 && ![408, 429].includes(response.status)) {
      throw new UnrecoverableError(error);
    }

    // Otros errores, incluidos 408, 429 y 5xx, pueden reintentarse según la configuración de BullMQ.
    throw new Error(error);
  }

  // Lee el cuerpo de la respuesta y lo convierte de JSON a un valor de JavaScript.
  // 'as Result' informa el tipo a TypeScript, pero no valida la respuesta en tiempo de ejecución.
  const result = await response.json() as Result;

  // Comprueba en tiempo de ejecución que el borrador no esté vacío
  // y que source tenga uno de los valores esperados.
  if (!result?.draft?.trim() || !['demo', 'ollama'].includes(result.source)) {
    throw new Error('Respuesta inválida');
  }

  // Devuelve el resultado a BullMQ; el trabajo queda completado y el resultado se guarda en Redis.
  return { draft: result.draft, source: result.source };
}, {
  connection,
  // Este worker puede tener hasta 3 trabajos en curso a la vez.
  // Las operaciones HTTP esperan de forma asíncrona; esto no crea 3 hilos de JavaScript.
  concurrency: 3
});

// Registra el ID y el mensaje de error cuando falla un trabajo.
worker.on('failed', (job, error) => console.error(job?.id, error.message));

// Registra errores emitidos por el worker, separados de los fallos de trabajos individuales.
worker.on('error', error => console.error(error.message));

// Ante Ctrl+C (SIGINT) o una señal de parada (SIGTERM), cierra el worker ordenadamente.
// process.once registra un listener que se ejecuta una sola vez para cada señal.
// worker.close deja de tomar trabajos nuevos y espera a que terminen los que ya están activos.
for (const event of ['SIGINT', 'SIGTERM']) {
  process.once(event, () => void worker.close());
}
