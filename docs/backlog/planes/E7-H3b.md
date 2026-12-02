# Plan E7-H3b · Sentry en web y worker

> Plan de trabajo; se borra al cerrar la parte. Criterio: «Sentry configurado en web y worker; logs estructurados» (E7-H3).

## Decisión de paquete
`@sentry/node` en los dos procesos (versión exacta 10.x), sin `@sentry/nextjs`:
- `action()`/`route()` no lanzan: capturan y llaman a `logger.error` (`error-response.ts`). El enganche útil es el logger.
- RSC y errores que escapan: `onRequestError` de `instrumentation.ts` (API estable de Next 16).
- Evita `withSentryConfig`, el plugin con Turbopack, archivos `sentry.*.config.ts` en la raíz, token de source maps y `NEXT_PUBLIC_SENTRY_DSN` en el build.
- `skipOpenTelemetrySetup: true`, `defaultIntegrations: false`; `@sentry/node` en `serverExternalPackages`; `import()` dinámico solo en nodejs.
- Plan B si falla build o arranque: `@sentry/nextjs` solo en la web, sin source maps ni cliente, mismo puerto y scrub.

## Diseño
- **Puerto** `src/shared/ports/error-reporter.ts`: `captureException`, `captureMessage`, `flush`; `noopErrorReporter`.
- **Scrub** `src/shared/adapters/error-scrub.ts` (puro): `beforeSend` que descarta DomainError (y su cadena `cause`); `request` solo con method y URL sin query; sin `user`, `breadcrumbs` ni `frame.vars`; redacta claves sensibles y textos (secretos literales del entorno, Bearer, JWT, PEM, contraseña de `postgres://`, query de URLs, `\nparams:` de Drizzle, correos).
- **Adaptador** `sentry-error-reporter.ts`: único import de `@sentry/node`. Sin DSN → noop sin `init`. Con DSN: `sendDefaultPii: false`, `linkedErrors`, `dedupe`, `inboundFilters`, `functionToString`; worker con `onUncaughtException` y `onUnhandledRejection` estricto; web con `onUnhandledRejection` en `warn`; `maxBreadcrumbs: 0`, sin tracing; tags `service`, `environment`, `release`. Si `init` lanza → `warn` y noop.
- **Estado global** `error-reporting.ts`: `getErrorReporter()` / `initErrorReporting(service)` (nunca lanza; arma la lista de secretos del entorno). Solo lo llaman la web y el worker; scripts y pruebas quedan en noop.
- **Logger** `reporting-logger.ts`: `logger.error` registra en pino y reporta (`captureException` si hay `err`, si no `captureMessage`); `warn`/`info`/`debug` no reportan. Tags por lista permitida (`requestId`, `tenantId`, `action`, `queue`, `queueJobId`, `process`, `code`, `reason`, `pgCode`, `errorName`, `statusCode`, `template`, `routePath`, `routeType`, `digest`); nunca `userId` ni correos.
- **Web:** `register()` inicializa tras validar el entorno; `onRequestError` ignora DomainError y digests de control de Next (`NEXT_REDIRECT`, `NEXT_NOT_FOUND`, …) y registra con `routePath` (plantilla, nunca la ruta real con tokens) y `digest`.
- **Worker:** `initErrorReporting('worker')` antes de arrancar; `flush(2000)` antes de cada `process.exit`. `runJobBatch` en `pg-boss-job-queue.ts` registra `logger.error` y relanza. Los handlers de PDF y avisos bajan su «will retry» a `warn`.
- **`src/env.ts`:** `getRuntimeInfo()` lee `RAILWAY_GIT_COMMIT_SHA` y `RAILWAY_ENVIRONMENT_NAME` (fuera de `envSchema`). Sin variables nuevas en `.env.example`.

## Pasos (un commit cada uno)
1. `chore`: dependencia, `'@sentry/*'` en el grupo SDKS del lint, `serverExternalPackages`, casos en `import-boundaries.test.ts`.
2. `feat`: puerto, scrub, adaptador, estado global, `getRuntimeInfo()` + pruebas.
3. `feat`: logger que reporta + pruebas.
4. `feat`: web (`instrumentation.ts`, `instrumentation-node.ts`) + pruebas; `pnpm build` sin DSN y `pnpm start` con y sin DSN.
5. `feat`: worker (init, flush, `runJobBatch`, handlers a `warn`) + pruebas.
6. `feat`: `scripts/sentry-check.ts` (`pnpm ops:sentry-check`).
7. `docs`: ADR-014, ADR-003, ADR-005, `operacion.md`, `arranque.md`, comentario de `SENTRY_DSN` en `.env.example`, backlog.

## Pruebas (sin red)
Scrub (cada regla, DomainError → null, ciclos); adaptador con DSN falso y transporte en memoria (nada sensible en los envelopes, tags presentes, ConflictError sin envelope); sin DSN no hay `init`; logger (qué reporta, tags permitidos, reporter que lanza no rompe); `runJobBatch`; `instrumentation` (build no inicializa, `onRequestError` con `routePath`, ignora `NEXT_REDIRECT`). E2E y CI sin cambios (sin DSN).

## Riesgos
- `@sentry/node` dentro de Next 16/Turbopack: verificar build y arranque (plan B).
- Ruido en la cuota gratuita: revisar usos de `logger.error` esperados y bajarlos a `warn`.
- Eventos perdidos al salir del worker: `flush(2000)`.

## Dudas abiertas
1. `@sentry/node` en ambos procesos (plan B: `@sentry/nextjs` en la web).
2. Navegador fuera del MVP.
3. No enviar `userId`.
4. Reportar cada fallo de job (no solo el último reintento).
5. Stacks legibles: probar `serverSourceMaps` sin token; si no, aceptar el stack del bundle.
6. DSN mal escrito impide arrancar (como hoy).
7. Un solo proyecto de Sentry con tag `service`.
8. `environment` y `release` desde las variables de Railway.
9. ADR-014 nueva.
10. Cuenta y DSN los crea y carga el líder.
