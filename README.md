# GROWI Lab · Borradores asíncronos

Prototipo independiente de práctica. No accede a GROWI, cuentas ni clientes. Usá temas ficticios. No publica contenido.

## Primera prueba en Mac

Con Docker Desktop encendido, abrí Terminal dentro de la carpeta descomprimida.

```sh
docker compose up --build -d
docker compose exec api npm test
curl -i http://localhost:3000/drafts -H 'Content-Type: application/json' -H 'Idempotency-Key: demo-1' -d '{"topic":"cambios en las reservas","tone":"cercano"}'
```

Copiá el valor de statusUrl y agregalo a http://localhost:3000 en el navegador. Vas a ver el estado y el resultado. Para cerrar el laboratorio ejecutá `docker compose down -v`. Esto elimina los datos de práctica.

## Cómo recorrer el código

1. api.ts valida el pedido, transforma la clave en un identificador y entrega HTTP 202. La respuesta confirma que el pedido fue aceptado, todavía puede fallar.
2. BullMQ guarda el trabajo en Redis. Con el mismo identificador, mientras el trabajo exista, el segundo envío recupera el original. Si cambia el contenido, devuelve 409. La retención se configura por antigüedad y cantidad, con limpieza al terminar trabajos.
3. worker.ts procesa hasta tres trabajos simultáneos por proceso y llama a FastAPI. Hay tres intentos totales para fallos transitorios. Un error de validación no se reintenta.
4. drafts.py devuelve una plantilla marcada demo. Para probar IA local en Docker Desktop, con Ollama accesible desde el contenedor y el modelo instalado, ejecutá `OLLAMA_MODEL=llama3.2 docker compose up -d python`. La respuesta del modelo debe llegar antes del timeout. No se validó esta opción.
5. test.mjs contiene las cinco pruebas con el runner de Node. Se probaron localmente los procesos con Node 24, Redis 6.2.14 y Python 3.12. Docker Compose queda pendiente de validación.

## Práctica para entrevistas

- Repetí el POST y después cambiá el tema sin cambiar la clave. Explicá por qué obtenés 409.
- Detené el worker con `docker compose stop worker`, enviá un pedido con otra clave, consultá el estado y ejecutá `docker compose start worker`.
- Detené Python con `docker compose stop python`. Enviá otra clave, verificá failed tras tres intentos y restaurá Python con `docker compose start python`.
- Agregá un tercer tono en TypeScript y Python, con una prueba que falle antes del cambio.
- Antes de usar datos reales agregá autenticación, aislamiento por cliente, límites y persistencia. Una cola puede volver a ejecutar una tarea. La deduplicación de trabajos no garantiza por sí sola que un efecto externo ocurra una única vez.

Para tu portfolio describilo como laboratorio independiente. Nunca lo atribuyas al sistema productivo ni a un empleador.
