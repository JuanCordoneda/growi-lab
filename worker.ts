// BullMQ procesa trabajos. UnrecoverableError evita reintentos.
import { Worker, UnrecoverableError } from 'bullmq';

// Usa la misma cola y conexión que la API.
import { connection, queueName, Draft, Result } from './shared';

// Usa la URL de FastAPI; si falta, usa la dirección local.
const endpoint = process.env.DRAFT_URL || 'http://127.0.0.1:8000/draft';

// Toma trabajos de la cola. Draft es la entrada y Result es la salida.
// BullMQ le pasa cada trabajo al bloque como job.
const worker = new Worker<Draft, Result>(queueName, async job => {
  // Envía el trabajo a FastAPI.
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // El cuerpo lleva topic y tone.
    body: JSON.stringify(job.data),
    // Cancela la solicitud si tarda más de 30 segundos.
    signal: AbortSignal.timeout(30000)
  });

  // Si FastAPI respondió con un error HTTP...
  if (!response.ok) {
    // Prepara un mensaje con el código de respuesta.
    const error = 'FastAPI HTTP ' + response.status;

    // No reintenta estos errores, salvo 408 y 429.
    if (response.status < 500 && ![408, 429].includes(response.status)) {
      throw new UnrecoverableError(error);
    }

    // Los errores 408, 429 y 5xx pueden reintentarse.
    throw new Error(error);
  }

  // Lee el JSON que devolvió FastAPI.
  // 'as Result' es una indicación para TypeScript; no valida los datos.
  const result = await response.json() as Result;

  // Comprueba que haya un borrador y que source sea válido.
  if (!result?.draft?.trim() || !['demo', 'ollama'].includes(result.source)) {
    throw new Error('Respuesta inválida');
  }

  // Devuelve el resultado a BullMQ.
  return { draft: result.draft, source: result.source };
}, {
  connection,
  // Puede procesar hasta 3 trabajos a la vez mientras espera respuestas HTTP.
  concurrency: 3
});

// Muestra el ID y el error si falla un trabajo.
worker.on('failed', (job, error) => console.error(job?.id, error.message));

// Muestra errores del worker.
worker.on('error', error => console.error(error.message));

// Ante Ctrl+C o una señal de parada, cierra el worker de forma ordenada.
// Deja de tomar trabajos y espera a que terminen los que ya están en curso.
for (const event of ['SIGINT', 'SIGTERM']) {
  process.once(event, () => void worker.close());
}
