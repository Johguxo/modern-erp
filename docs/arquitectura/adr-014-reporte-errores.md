# ADR-014 – Reporte de errores con Sentry

**Fecha:** 2 dic 2026 · **Estado:** aceptada

## Contexto
ADR-003 fijó «logs estructurados (pino) + Sentry (plan gratuito)», pero Sentry no existía en el código. Hoy un error inesperado queda en el log de Railway y nadie se entera hasta que alguien lo busca. E7-H3 pide «Sentry configurado en web y worker».

Cómo falla esta app, que condiciona dónde enganchar el reporte:
- `action()`, `route()` y `publicAction()` no dejan escapar errores: los capturan, los traducen a un `ActionError` y llaman a `logger.error({ err })` (`src/app/_lib/error-response.ts`). Los `DomainError` son respuestas esperadas (404, 409, validación) y se registran en `info`.
- Lo que sí escapa son errores de render (RSC) y de route handlers fuera de esos helpers. Next 16 los entrega a `onRequestError` de `src/instrumentation.ts`.
- El worker (`pnpm worker`) no pasa por Next: sus fallos salen por `logger.error` en los handlers, por los eventos `error` de pg-boss y por excepciones sin manejar.
- Los datos son de clientes (empresas, personas, correos, montos). Un reporte de errores no puede sacar nada de eso del proceso.

## Opciones

### A. `@sentry/node` en la web y el worker, enganchado al logger (recomendada)
Un adaptador detrás de un puerto `ErrorReporter`. `logger.error` reporta; `onRequestError` registra con `logger.error`. Sin tracing, sin breadcrumbs, sin integraciones por defecto y con OpenTelemetry fuera.
- **Ventajas:** un solo SDK para los dos procesos. No toca el empaquetado de Next (ni `withSentryConfig`, ni plugin de Turbopack, ni archivos `sentry.*.config.ts`, ni token de source maps). Todo error que ya se registra como error se reporta, sin tocar los casos de uso. Cumple ADR-001: el SDK vive en `src/shared/adapters/`.
- **Desventajas:** sin source maps subidos, los stacks de la web salen del bundle de Next (menos legibles). Sin navegador: los errores del cliente no se ven.
- **Backend separado (ADR-001):** el puerto y el adaptador se mueven tal cual. **Multi-cliente:** `tenantId` viaja como tag; el aislamiento no se ve afectado.

### B. `@sentry/nextjs` en la web y `@sentry/node` en el worker
La integración oficial: instrumenta el servidor, el edge y el navegador, y sube source maps.
- **Ventajas:** stacks legibles y errores del navegador.
- **Desventajas:** `withSentryConfig` y su plugin con Turbopack, un token de subida de source maps (secreto de build), `NEXT_PUBLIC_SENTRY_DSN` en el cliente, dos SDK distintos y más superficie de datos (cookies, headers, replays). Es mucho para el MVP.
- **Backend separado / multi-cliente:** igual que A.

### C. Solo logs
- **Ventajas:** cero trabajo.
- **Desventajas:** contradice ADR-003 y el criterio de E7-H3. Descartada.

## Decisión
Opción A. `@sentry/node` 10.x, versión exacta en `package.json`. **Plan B** si `next build` o el arranque fallaran con `@sentry/node` dentro de Next 16: `@sentry/nextjs` solo en la web, sin source maps ni cliente, detrás del mismo puerto y con el mismo depurado.

1. **Puerto** `src/shared/ports/error-reporter.ts`: `ErrorReporter { captureException, captureMessage, flush }` y `noopErrorReporter`. Nunca lanza.
2. **Adaptador** `src/shared/adapters/sentry-error-reporter.ts`: único import en tiempo de ejecución de `@sentry/node` (`error-scrub.ts` solo lo importa como tipo). `Sentry.init` con `skipOpenTelemetrySetup: true`, `defaultIntegrations: false` y solo estas integraciones: `linkedErrors`, `dedupe`, `eventFilters`, `functionToString`, `onUnhandledRejection` (en el worker `strict`; en la web `none`, porque Next ya tiene su propio listener) y, solo en el worker, `onUncaughtException`. `registerEsmLoaderHooks: false` (en `@sentry/node-core` 10.78 `init` registra el hook ESM de import-in-the-middle si no es `false`, aunque OTel y las integraciones estén apagados), `includeServerName: false`, `sendDefaultPii: false`, `maxBreadcrumbs: 0`, sin `tracesSampleRate`. Tags fijos: `service` (`web`, `worker` o `check`), `environment` y `release`. Un solo proyecto de Sentry para todo.
3. **Estado del proceso** `src/shared/adapters/error-reporting.ts`: `initErrorReporting(service)` y `getErrorReporter()`. **Sin `SENTRY_DSN` no hay `Sentry.init`, no se carga `@sentry/node` y no hay red** (el import es dinámico). Un DSN mal escrito sigue fallando al arrancar (`z.url()` en `env.ts`). Si `init` lanza, se registra un `warn` y el proceso sigue sin reporte. Solo lo llaman la web (`instrumentation-node.ts`, tras validar el entorno) y el worker (`worker.ts`); scripts y pruebas quedan en el reporte vacío (excepto `pnpm ops:sentry-check`).
4. **`environment` y `release`** salen de `RAILWAY_ENVIRONMENT_NAME` (si no, `NODE_ENV`) y `RAILWAY_GIT_COMMIT_SHA`, vía `getRuntimeInfo()` en `src/env.ts`. No son parte de `envSchema` ni van en `.env.example`.
5. **Qué se reporta.** `logger.error` (decorador `src/shared/adapters/reporting-logger.ts`, que envuelve al logger de `getLogger()`): `captureException` si trae `err`, si no `captureMessage`. `warn`, `info` y `debug` nunca reportan. Por eso las condiciones esperadas se registran en `warn`, no en `error`. `onRequestError` registra con `logger.error` usando la **plantilla** de la ruta (`/solicitudes/[id]`, nunca la ruta real, que puede llevar tokens) y el `digest`, e ignora los `DomainError` y los digests de control de Next (`NEXT_REDIRECT`, `NEXT_NOT_FOUND`, `NEXT_HTTP_ERROR_FALLBACK`, `DYNAMIC_SERVER_USAGE`...).
6. **Worker.** `runJobBatch` (en `pg-boss-job-queue.ts`) registra con `logger.error` **cada** fallo de un job y lo relanza para que pg-boss aplique los reintentos. Los handlers que ya relanzan (PDF, avisos por correo) registran «will retry» en `warn` para no reportar dos veces. Antes de cada `process.exit` se espera `flush(2000)`.
7. **Depurado** (`src/shared/adapters/error-scrub.ts`, puro, en `beforeSend`):
   - Se descartan los `DomainError` y los errores con uno en su cadena `cause`.
   - Se eliminan `user`, `breadcrumbs`, `server_name` y las variables locales de los frames. `request` queda en método y URL sin query.
   - Los textos pasan por una redacción: secretos literales del entorno (claves y URL de base), Bearer, JWT, PEM, contraseña de `postgres://`, query de URL, `params:` de Drizzle y correos. En `tags`, `extra` y `contexts` se redactan además las claves sensibles.
   - Tags solo por lista permitida (`requestId`, `tenantId`, `action`, `queue`, `queueJobId`, `process`, `code`, `reason`, `pgCode`, `errorName`, `statusCode`, `template`, `routePath`, `routeType`, `digest`). **Nunca `userId` ni correos.**
8. **Fuera del MVP:** navegador (errores del cliente), tracing y rendimiento, replays, subida de source maps y `experimental.serverSourceMaps` (no se probó: sin DSN real no se puede comprobar el efecto y suma memoria al build).
9. **Imports.** `@sentry/*` entra al grupo de SDK externos de `tooling/eslint-import-boundaries.mjs`: solo `src/shared/adapters/` (y `infrastructure/`) lo importan. `@sentry/node` va en `serverExternalPackages` de `next.config.ts`.
10. **Pruebas, sin red:** DSN falso y transporte en memoria. Cubren el depurado (cada regla, ciclos, `DomainError` → sin evento), el adaptador (tags, `environment`, `release`, nada sensible en el evento, deduplicación), el logger (qué reporta y qué tags), `runJobBatch` y `instrumentation`. CI y E2E no cambian (sin DSN).

## Consecuencias
- **Dependencia nueva:** `@sentry/node`. En ADR-003 la fila «Observabilidad» describe el adaptador y la regla de imports suma `@sentry/*`. En ADR-005 el punto 6 (logs) suma el reporte de `logger.error`.
- **Operación:** el líder crea la cuenta y el proyecto de Sentry y carga `SENTRY_DSN` en `web` y `worker` (`docs/setup/operacion.md`). `pnpm ops:sentry-check` envía un evento de prueba.
- **Cuota gratuita:** un `logger.error` por una condición esperada gasta cuota y genera ruido. Regla del equipo: lo esperado va en `warn`; `error` es para lo que alguien debe revisar. Cada reintento de un job fallido cuenta como un evento (Sentry los agrupa por stack; `dedupeIntegration` puede colapsar reintentos consecutivos con el mismo mensaje y stack en uno solo).
- **Stacks de la web:** salen del bundle de Next, sin source maps subidos. Se aceptan para el MVP; si estorban, una historia aparte puede subir source maps (requiere un token de subida solo en el build, nunca en runtime).
- **Privacidad:** el depurado es una lista de lo permitido, no de lo prohibido: un campo nuevo no sale a menos que se agregue. Una nueva clave de tag exige cambiar `REPORT_TAG_KEYS` y su prueba.
- **Riesgo:** `@sentry/node` instrumenta módulos de Node al cargar; por eso se desactivan las integraciones por defecto y OpenTelemetry. Si una versión futura rompiera el build, se aplica el plan B.
