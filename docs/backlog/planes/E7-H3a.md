# Plan E7-H3 (parte A) · Despliegue en Railway sin credenciales

> Plan de trabajo; se borra al cerrar la parte. Decisiones de infraestructura del líder: Railway `modern-erp` (US East), servicios `web` (`pnpm start`) y `worker` (`pnpm worker`), despliegue solo desde `main` con «Wait for CI», Supabase us-east-1, archivos en GCS (ADR-013). Las variables de producción las carga el líder.

## Hallazgos
- El worker no necesita build: `pnpm worker` usa `tsx` (en `dependencies`). `--env-file-if-exists` no hace nada en Railway.
- `pnpm build` no necesita variables (`getEnv()` perezoso); no hace falta `output: 'standalone'`.
- `pnpm db:migrate` solo necesita `DATABASE_URL_ADMIN`. La migración 0000 crea `app_user` sin login: la primera vez el líder corre `alter role app_user with login password …` (ADR-004 §7).
- El worker valida todo `envSchema` y necesita `NODE_ENV=production` explícito (mailer y nivel de log).
- `arranque.md:19` dice São Paulo; la región es us-east-1.
- `create-superadmin` exige `SEED_DEFAULT_PASSWORD` aunque con `--allow-production` la ignore.
- No hay endpoint de salud: `/login` es pública.

## Pasos (un commit cada uno)
1. `ci`: `.github/workflows/deploy-db.yml` — `workflow_dispatch` con input `confirm`; guardia que falla si la ref no es `main` o `confirm != 'produccion'`; `environment: production`; `concurrency` sin cancelar; `pnpm install --frozen-lockfile` + `pnpm db:migrate` con `DATABASE_URL_ADMIN` solo en ese paso.
2. `chore`: `railway/web.json` (build `pnpm build`, start `pnpm start`, healthcheck `/login`, restart ON_FAILURE) y `railway/worker.json` (build sin `next build`, start `pnpm worker`, sin healthcheck, `drainingSeconds: 30`).
3. `docs`: `docs/setup/operacion.md` (mapa y variables por servicio, primer despliegue, rutina, revertir, crear cliente, `deploy-db`); `arranque.md` (us-east-1, Railway, Sentry parte B); ADR-003 (fila Despliegue).
4. `docs`: estado de E7-H3 (criterios de la parte A, nota de la parte B, `en curso`).

## Criterios
| Criterio | Parte A | Parte B |
|---|---|---|
| Migraciones por `deploy-db` | Workflow y procedimiento | Primera corrida real |
| Railway web y worker | Config-as-code, variables documentadas | Carga de variables y primer despliegue |
| Dominio HTTPS | — | Sí |
| Sentry y logs | Logs pino documentados | Sentry |
| Respaldo diario | Mención en «Revertir» | Confirmarlo |
| `operacion.md` | Completo | Dominio, Sentry, respaldos |

## Riesgos
- `DATABASE_URL_ADMIN` debe ir por el pooler en modo sesión (la conexión directa es solo IPv6).
- Límite de clientes del pooler en modo sesión.
- Reenvío de SIGTERM por pnpm (verificar en parte B).
- Railpack con un build vacío (alternativa `RAILPACK_BUILD_CMD`).

## Dudas abiertas
1. `deploy-db` manual (no automático en push a `main`).
2. Sin `/api/health`: healthcheck en `/login`.
3. No separar el esquema de env del worker; mismas variables + `NODE_ENV=production`.
4. `create-superadmin`: documentar valor de relleno de `SEED_DEFAULT_PASSWORD` (o fix mínimo aparte).
5. Sin ADR nueva; fila en CLAUDE.md solo si el líder la aprueba.
6. `create-superadmin` se corre con `railway ssh` en el worker.
