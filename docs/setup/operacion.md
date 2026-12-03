# Operación: desplegar, revertir y crear un cliente

Guía de producción (E7-H3). La parte A (E7-H3a) deja listo el workflow `deploy-db`, la configuración de Railway y este documento. Lo que necesita credenciales o decisiones del líder queda marcado **Pendiente (parte B)**: dominio con HTTPS, cargar el DSN de Sentry (el código ya está, ver la sección G) y confirmar el respaldo diario.

Quién hace qué: la carga de variables, los secretos de GitHub y los accesos a Supabase y Railway son del **líder del proyecto**. Nunca pegues valores de variables en issues, PRs ni chats; aquí solo hay nombres.

## A. Mapa de producción

| Pieza | Dónde | Notas |
|---|---|---|
| Código | GitHub `Johguxo/modern-erp`, rama `main` | Railway despliega solo desde `main`, con «Wait for CI» activado |
| `web` | Railway, proyecto `modern-erp`, región US East | Next.js: `pnpm build` y `pnpm start`. Config: `railway/web.json` |
| `worker` | Mismo proyecto y región | pg-boss: `node --import tsx src/worker.ts` (mismo código que `pnpm worker`, sin pnpm de por medio para que reciba SIGTERM), sin puerto ni build de Next. Config: `railway/worker.json` |
| Base y Auth | Supabase, región us-east-1 | Postgres con RLS (ADR-004), Auth con SMTP de Resend |
| Archivos | Google Cloud Storage (ADR-013) | Dos buckets: documentos (privado) y logos (público); ver `arranque.md` |
| Correo | Resend | Avisos de aprobación y correos de Auth |
| Migraciones | GitHub Actions `deploy-db` | Manual, desde `main` (sección F) |

### Variables por servicio

`web` y `worker` llevan **las mismas variables**: el worker valida todo `envSchema` (`src/env.ts`) al arrancar. En Railway, cárgalas una vez como *Shared Variables* del proyecto y compártelas con los dos servicios. Referencia de nombres y formatos: `.env.example`.

| Variable | web | worker | Notas |
|---|---|---|---|
| `NODE_ENV` | `production` | `production` | `next build` y `next start` ya lo ponen en `web`. En el **worker hay que fijarlo a mano**: define el mailer y el nivel de log |
| `APP_URL` | Sí | Sí | URL pública de la app (con `https://`). Hasta tener dominio, la de Railway |
| `SESSION_SECRET` | Sí | Sí | 32+ caracteres aleatorios |
| `NEXT_PUBLIC_SUPABASE_URL` | Sí | Sí | |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Sí | Sí | |
| `SUPABASE_SERVICE_ROLE_KEY` | Sí | Sí | Solo servidor |
| `DATABASE_URL` | Sí | Sí | Conexión con el rol `app_user` (RLS activo), ver abajo |
| `DATABASE_URL_ADMIN` | Sí | Sí | Conexión con el rol dueño, ver abajo |
| `RESEND_API_KEY` | Sí | Sí | Sin ella no sale ningún correo en producción |
| `MAIL_FROM` | Sí | Sí | Formato `Nombre <correo>`; el dominio debe estar verificado en Resend |
| `REMINDER_HOURS` | Opcional | Opcional | Por defecto 24 |
| `FILE_STORAGE_PROVIDER` | `gcs` | `gcs` | |
| `GCP_SERVICE_ACCOUNT_KEY_B64` | Sí | Sí | Obligatoria con `gcs` |
| `GCS_BUCKET_DOCUMENTS` | Sí | Sí | Obligatoria con `gcs` |
| `GCS_BUCKET_BRAND_ASSETS` | Sí | Sí | Obligatoria con `gcs` |
| `LOG_LEVEL` | Opcional | Opcional | Por defecto `info` en producción |
| `SENTRY_DSN` | Opcional | Opcional | Activa el reporte de errores (sección G). Sin ella no hay Sentry ni red. **Pendiente (parte B)**: cargarla |

No cargues en producción `MAILPIT_URL`, `SEED_*` ni `SUPABASE_PROJECT_REF`/`SUPABASE_ACCESS_TOKEN` (son de desarrollo).

**Las dos conexiones a la base** salen de Supabase (*Connect → Connection pooling*) y son distintas:

- `DATABASE_URL` (la usa la web): pooler en **modo transacción, puerto 6543**, con usuario `app_user.<ref>` (el rol más el *project ref*). Es el rol sin permisos de dueño, sujeto a RLS. El worker no la usa para consultar, pero la exige para validar el entorno (ADR-004 §9), así que también debe estar cargada ahí.
- `DATABASE_URL_ADMIN` (migraciones, `deploy-db`, y en runtime la web y el worker): pooler en **modo sesión, puerto 5432**, con usuario `postgres.<ref>`. No uses la conexión directa (`db.<ref>.supabase.co`): es solo IPv6 y ni GitHub Actions ni Railway la alcanzan de forma fiable.

La web (produce jobs con pg-boss y usa `getDbAdmin()`) y el worker (pg-boss y `dbAdmin`) mantienen conexiones con `DATABASE_URL_ADMIN`: pg-boss abre un pool de 10 por proceso y `dbAdmin` uno de 5. En modo sesión, web + worker pueden sumar ~30 conexiones; súmale `deploy-db`, y durante un despliegue conviven la instancia vieja y la nueva. Ver el pendiente del Pool Size en «Pendiente (parte B)».

`DATABASE_URL_ADMIN` también va en el environment `production` de GitHub, como secreto, para `deploy-db`.

## B. Primer despliegue (checklist del líder)

Hazlo en este orden; cada paso depende del anterior.

1. **SMTP de Auth con Resend** (*Authentication → SMTP*): host, usuario y clave de Resend, y remitente del dominio verificado. Revisa la plantilla de **recovery** (recuperar contraseña): sirve para fijar la contraseña real del SuperAdmin (último paso).
2. **GitHub**: *Settings → Environments → New environment* `production`. En *Deployment branches and tags*, «Selected branches» = solo `main`. Agrega el secreto `DATABASE_URL_ADMIN`. Opcional: revisores requeridos.
3. **Primer release `develop` → `main`** (`/release`). Hoy `origin/main` solo tiene el kit inicial; el release lleva a `main` el workflow `deploy-db` y los `railway/*.json`. Railway aún no está conectado, así que no despliega nada.
4. **Migrar**: *Actions → Deploy DB → Run workflow*, rama `main`, `confirm` = `produccion` (sección F). «Run workflow» aparece cuando el workflow llega a `main`, la rama por defecto del repositorio.
5. **Contraseña de `app_user`** (ADR-004 §7). La migración 0000 crea el rol sin login. En el SQL Editor de Supabase, una sola vez:

   ```sql
   alter role app_user with login password '<secreto>';
   ```

   Usa un valor largo y aleatorio, y guárdalo solo en `DATABASE_URL` de Railway.
6. **Railway, proyecto `modern-erp`**: crea los servicios `web` y `worker` desde el repositorio `Johguxo/modern-erp`. En cada uno (*Settings*):
   - Rama de despliegue: `main`. Activa **Wait for CI**.
   - Región: US East.
   - **Config file path**: `/railway/web.json` en `web` y `/railway/worker.json` en `worker` (ruta absoluta desde la raíz del repo).
   - Con `railway/web.json` el healthcheck es `/login` y no hace falta nada más en `web`. No generes dominio público para `worker`.
   - En `web`: *Networking → Generate Domain*. Esa URL (con `https://`) es el valor de `APP_URL`.
7. **Variables**: carga las *Shared Variables* de la sección A, con `APP_URL` = la URL generada en el paso 6, y compártelas con los dos servicios; agrega `NODE_ENV=production` al `worker`.
   - Vuelve a **Supabase Auth** (*Authentication → URL Configuration*): `Site URL` = `APP_URL`; en *Redirect URLs*, `APP_URL` con `/**` al final. Sin esto, los enlaces de invitación y de recuperar contraseña apuntan al lugar equivocado. Hazlo antes del paso 11.
8. **Desplegar** los dos servicios (primer despliegue desde `main`).
9. **Comprobar el worker**: en sus logs debe aparecer `worker started` con la lista `queues` (las colas definidas en `src/shared/ports/job-queue.ts`). Si dice «Variables de entorno inválidas o faltantes», el mensaje lista los nombres que faltan.
10. **Comprobar la web**: el despliegue termina en verde (el healthcheck pega a `/login`) y `https://<url>/login` carga.
11. **Crear el SuperAdmin** (sección E.1) y fijar su contraseña con «¿Olvidaste tu contraseña?».

### Pendiente (parte B)

- **Dominio** `app.linkus.pe` (o el que se defina) con HTTPS en el servicio `web`; después, actualizar `APP_URL`, `Site URL` y *Redirect URLs*.
- **Sentry**: crear la cuenta y cargar `SENTRY_DSN` en `web` y `worker` (sección G). Mientras no esté, los logs estructurados (pino, JSON por línea) se leen en la pestaña *Logs* de cada servicio de Railway.
- **Respaldo diario**: confirmar en Supabase (*Database → Backups*) que el plan del proyecto lo incluye y que hay copias recientes.
- Revisar el *Pool Size* del pooler de Supabase contra la suma de conexiones en modo sesión (web + worker + `deploy-db`, con instancias viejas y nuevas durante un despliegue); si se queda corto aparece `MaxClientsInSessionMode`. En una historia aparte, considerar pasar `max` a PgBoss para reducir su pool de 10.
- Verificar que el worker (`node --import tsx src/worker.ts`) recibe el SIGTERM de Railway y apaga limpio (`worker stopped`).
- Verificar en la UI de Railway que `drainingSeconds` y el healthcheck de `railway/*.json` se aplicaron.

## C. Desplegar (rutina)

1. Las historias entran a `develop` por PR. Cuando `develop` está estable, el líder corre `/release`: abre el PR `develop` → `main`, lo aprueba y lo integra con merge commit.
2. Al llegar a `main`, el CI corre y, si pasa, Railway despliega `web` y `worker` solos (*Wait for CI*).
3. **Si el release incluye migraciones**, corre `deploy-db` justo después del merge (sección F), sin esperar a que termine el despliegue.
4. Comprueba que `web` quedó en verde, que el worker registra `worker started` y que `/login` carga.

**Regla de migraciones compatibles.** Entre `deploy-db` y el fin del despliegue conviven el código viejo y la base nueva (o al revés), así que toda migración debe funcionar con la versión anterior del código:

- **Expandir, luego contraer.** Primero agrega (columnas nulas o con valor por defecto, tablas, índices); el código nuevo empieza a usarlas; en un release posterior, elimina lo que ya nada usa.
- No renombres ni borres una columna que el código desplegado todavía lee.
- No agregues una columna `NOT NULL` sin valor por defecto.

## D. Revertir

1. **Código**: en Railway, *Deployments*, abre el despliegue anterior bueno y pulsa **Redeploy**, en **los dos servicios** (`web` y `worker`). Es inmediato y no toca la base.
2. **Corregir en `main`**: si hay que dejar el arreglo en el código, una rama `fix/<slug>` desde `main` con PR a `main` (con aprobación del líder) y luego sincronizar `main` → `develop`; o un `git revert` del merge del release. Nunca push directo.
3. **La base solo avanza.** No hay migraciones «hacia atrás». Si una migración fue mala, se corrige con una migración nueva (expandir/contraer) en otro release. Por eso la regla de la sección C es la que evita la mayoría de reversiones.
4. **Último recurso**: restaurar desde el respaldo de Supabase. Pierde los datos posteriores al punto restaurado y requiere al líder. **Pendiente (parte B)**: confirmar el respaldo diario y su retención (ver la sección B).

## E. Crear un cliente

### E.1 Primer SuperAdmin (una sola vez)

`pnpm admin:create-superadmin` se niega fuera de local salvo con `--allow-production`, y ahí ignora la contraseña y pone una aleatoria que no se muestra. Aun así el script **exige** `SEED_DEFAULT_PASSWORD` (12+ caracteres) para validar el entorno: dale un valor de relleno aleatorio, no la contraseña real.

Corre el script en el servicio `worker` de Railway (ya tiene las variables de producción). En el contenedor no hay `pnpm`:

```bash
railway ssh --service worker   # o la consola del servicio en el panel de Railway
# dentro de la sesión: la shell no hereda el PATH del proceso (Railpack instala node fuera del PATH
# por defecto) y la imagen no trae pnpm, así que se toma el PATH del worker y se llama a node directo
export $(tr '\0' '\n' < /proc/1/environ | grep '^PATH=')
cd /app
SEED_SUPERADMIN_EMAIL=<correo> SEED_DEFAULT_PASSWORD=<12+ caracteres de relleno> \
  node --import tsx scripts/create-superadmin.ts --allow-production
```

Si `node` sigue sin aparecer, `ls -l /proc/1/exe` muestra la ruta del binario con el que corre el worker.

La contraseña real se fija después: entra a `/login`, pulsa «¿Olvidaste tu contraseña?» y sigue el correo (requiere el SMTP del paso 1 de la sección B). Si el usuario ya existe, el script solo lo hace SuperAdmin.

### E.2 Alta de un cliente

1. Entra con el SuperAdmin a `/admin/clientes` y crea uno nuevo (`/admin/clientes/nuevo`).
2. Completa el formulario: **Nombre de la empresa**, **Identificador (slug)** (minúsculas, números y guiones; no se puede cambiar), **Plan**, **Límite de usuarios** (vacío usa el del plan), **Moneda** (PEN o USD), la numeración de SOF (**Prefijo** y **Siguiente número**, por ejemplo `SOF-` y el correlativo con el que ya trabajan) y, al final, el **Correo del primer administrador**.
3. «Crear cliente» deja listo el tenant (settings, suscripción, almacén por defecto, secuencia y política de aprobación estándar) y envía la invitación al administrador, que vence en 7 días. Si el correo falla, se reenvía desde el detalle del cliente.
4. Desde ahí, el administrador del cliente configura usuarios, catálogo, equipos y stock (E7-H4 para Genrent). Al entregar el cliente, comparte también las guías de `docs/guias/` exportadas a PDF (ver `docs/guias/README.md`; antes reemplaza el marcador `[URL de LinkUs]` por la dirección real).

**Nunca corras `pnpm db:seed` en producción.** Es para local y demo; crearía cuentas de demo con contraseñas conocidas.

## F. `deploy-db`

Workflow `.github/workflows/deploy-db.yml`: aplica `src/db/migrations` a producción con `pnpm db:migrate`.

- **Cómo correrlo**: *Actions → Deploy DB → Run workflow*, **Use workflow from: `main`**, `confirm` = `produccion`.
- **Protecciones**: el primer paso falla (queda en rojo, no se salta) si la rama no es `main` o si `confirm` no es `produccion`; usa el environment `production` de GitHub (con ramas permitidas solo `main` y el secreto `DATABASE_URL_ADMIN`); permisos de solo lectura; una sola corrida a la vez (no se cancela una en curso); límite de 10 minutos. El secreto llega únicamente al paso de migración.
- **Si falla**:
  - *Falla la guardia*: elegiste otra rama o escribiste mal `confirm`; vuelve a lanzarlo.
  - *No se ve «Run workflow»*: el workflow aún no está en `main`; haz primero el release `develop` → `main`.
  - *El environment bloquea el job* («Deployment branches»): la ejecución no es desde `main`.
  - *Error de conexión o de variable*: revisa que `DATABASE_URL_ADMIN` sea la del pooler en **modo sesión (5432)** con `postgres.<ref>`. La conexión directa no funciona por ser solo IPv6; si el pooler agota sus clientes, espera y reintenta.
  - *Error de SQL en una migración*: no edites la migración ya aplicada; corrígela con una migración nueva, vuelve a correr `deploy-db` y, si el código nuevo depende de ella, no despliegues (o revierte según la sección D). Revisa el estado real de la base antes de reintentar.
- Se puede volver a correr: solo aplica las migraciones pendientes.

## G. Sentry (reporte de errores)

El código ya está (E7-H3b, [ADR-014](../arquitectura/adr-014-reporte-errores.md)): `web` y `worker` reportan a Sentry **solo si existe `SENTRY_DSN`**. Sin esa variable no se carga el SDK ni hay red (local, CI y E2E funcionan igual). Lo que falta es de la cuenta del líder.

**Activarlo (líder):**

1. Crea la cuenta en sentry.io (plan gratuito) y **un solo proyecto**, de plataforma **Node.js** (no Next.js: la app usa `@sentry/node`, sin el SDK de Next ni de navegador). `web` y `worker` reportan al mismo proyecto y se distinguen por el tag `service`.
2. Copia el **DSN** del proyecto (*Settings → Client Keys*). No hace falta ningún token ni *auth token* de source maps.
3. En Railway, agrega `SENTRY_DSN` a las *Shared Variables* y compártela con `web` y `worker` (sección A). Redespliega los dos. Nunca pegues el DSN en issues, PRs ni chats.
4. Comprueba (sección «Comprobar») y configura una alerta: *Alerts → Create Alert → Issues*, «cuando llega un issue nuevo» → correo al líder.

**Qué verás.** Cada evento trae los tags `service` (`web` o `worker`), `environment` (el de Railway; si no, `NODE_ENV`) y `release` (el commit desplegado, `RAILWAY_GIT_COMMIT_SHA`), más `requestId`, `tenantId`, `queue`, `routePath` y similares cuando existen. Nunca `userId` ni correos. Se reportan los `logger.error` (errores inesperados de acciones, fallos de cada intento de un job, errores de pg-boss), los errores que escapan de una página o un route handler y las excepciones sin manejar del worker. Los errores de dominio (404, 409, validación) no se reportan.

**Qué no se envía.** Usuario, IP, cookies, encabezados, cuerpos, query de URL, breadcrumbs, variables locales ni parámetros SQL; los secretos del entorno y los correos que aparezcan en un texto se tachan.

**Comprobar.** Con `SENTRY_DSN` cargada (por ejemplo, desde una terminal con el DSN en el entorno): `pnpm ops:sentry-check` envía un evento de prueba (tag `service=check`). Aparece en Sentry en unos segundos; ignóralo y ciérralo. El comando solo necesita `SENTRY_DSN` (no valida el resto de las variables de la app). Si falta el DSN, o Sentry no acepta su formato, lo dice y sale con 1 (son dos mensajes distintos). Un DSN con el formato correcto pero de otro proyecto no da error en el comando: confirma siempre en Sentry que el evento llegó.

**Límites conocidos.**
- Los stacks de la web salen del bundle de Next (sin source maps subidos): son menos legibles, pero traen el mensaje, el tag `routePath` y el `digest`. Mejorarlo (subir source maps con un token solo de build) sería una historia aparte.
- No hay reporte de errores del navegador ni tracing (fuera del MVP).
- Cuota gratuita: cada reintento fallido de un job cuenta como un evento (Sentry puede colapsar reintentos seguidos con el mismo mensaje y stack en uno solo). Si hay ruido, revisa qué `logger.error` es en realidad una condición esperada y pásalo a `warn`.
