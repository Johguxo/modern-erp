# Arranque: de este kit a la primera historia

## 1. Lo que necesitas instalar en tu computadora

| Herramienta | Para qué | Cómo verificar |
|---|---|---|
| Node.js 22 LTS | Ejecutar la app | `node -v` |
| pnpm | Paquetes | `pnpm -v` (`corepack enable` lo instala) |
| Docker Desktop (con WSL2 en Windows) | Supabase local | `docker ps` |
| Supabase CLI | Base de datos, Auth y Storage locales | Viene en `devDependencies`: `pnpm exec supabase --version` (no hace falta instalarla global) |
| Git y GitHub CLI | Repositorio y PRs | `git --version`, `gh auth status` |
| Claude Code | La fábrica | `claude --version` |

## 2. Cuentas

| Servicio | Qué crear | Cuándo |
|---|---|---|
| GitHub | Repositorio `Johguxo/modern-erp` (ya creado) | Hecho |
| Supabase | Proyecto de producción (región us-east-1) | Antes de E7 (para desarrollar basta el local) |
| Railway | Proyecto `modern-erp` (US East) con servicios `web` y `worker`; despliegue y operación en [operacion.md](operacion.md) | En E7 |
| Resend | Cuenta y dominio `linkus.pe` verificado (SPF, DKIM y DMARC en el DNS; sin eso los correos van a spam). El servicio `worker` de Railway necesita `RESEND_API_KEY`, `MAIL_FROM` y `APP_URL`: los avisos de aprobación salen desde ahí (ADR-010) | En E5 |
| Sentry | Un proyecto de tipo Node.js (no Next.js) para web y worker; el DSN va en `SENTRY_DSN` (pendiente: parte B de E7-H3, ver [operacion.md](operacion.md), sección G) | En E7 |

## 3. Preparar el repositorio

```bash
gh repo clone Johguxo/modern-erp
cd modern-erp
# Descomprime aquí el contenido del kit (CLAUDE.md, .claude/, .mcp.json, docs/, .env.example, .gitignore)
git add . && git commit -m "docs: kit inicial de planificación y harness de Claude Code"
git push -u origin main
git switch -c develop && git push -u origin develop   # rama de integración
cp .env.example .env.local
```

## 3b. Base de datos local

```bash
pnpm install
pnpm exec supabase start        # la primera vez descarga imágenes de Docker (varios minutos)
pnpm exec supabase status -o env  # claves locales para .env.local
pnpm db:migrate                 # aplica src/db/migrations
pnpm test:int                   # pruebas de integración (RLS, roles)
```

- Copia a tu `.env.local` las claves que imprime `supabase status`: `ANON_KEY` → `NEXT_PUBLIC_SUPABASE_ANON_KEY` y `SERVICE_ROLE_KEY` → `SUPABASE_SERVICE_ROLE_KEY`. Las URLs de `.env.example` ya apuntan a la base local.
- `pnpm db:reset` recrea la base local desde cero (login local de `app_user` + migraciones).
- `pnpm exec supabase stop` la detiene conservando los datos. Studio: http://127.0.0.1:54323 · correos: http://127.0.0.1:54324.
- Usa los puertos 54321–54327: si tienes otro proyecto de Supabase corriendo, detenlo antes (`pnpm exec supabase stop --project-id <otro>`).
- Las migraciones solo se crean con drizzle-kit (`pnpm db:generate`, o `pnpm db:generate --custom --name=<slug>` para SQL a mano). No uses `supabase migration`.

### Storage (logos y documentos)

```bash
pnpm exec supabase seed buckets   # crea los buckets de supabase/config.toml (brand-assets y documents)
```

- `brand-assets` guarda los logos de los clientes (E1-H5): **público**, solo PNG/JPEG/WebP, hasta 512 KiB. La ruta es `<tenantId>/brand/logo-<uuid>.<ext>`; la arma el servidor.
- **Producción:** va en Google Cloud Storage, ver [Producción (GCS, ADR-013)](#producción-gcs-adr-013).
- `documents` guarda los PDF de los SOF (E5-H1): **privado**, solo `application/pdf`, hasta 10 MiB. La clave es `<tenantId>/request/<id>/sof-v<version>.pdf`; se descarga solo por URL firmada de 60 s.
- **Producción:** igual, en GCS (bucket privado: si quedara público, los PDF serían legibles por su ruta).
- Si el bucket local no aparece después de cambiar `config.toml`, corre `pnpm exec supabase seed buckets`.
- Las pruebas de integración del adaptador de Storage corren solo si exportas `SUPABASE_SERVICE_ROLE_KEY` y el bucket existe; si no, se omiten (en CI solo corre Postgres).

#### Producción (GCS, ADR-013)

En producción los archivos van a Google Cloud Storage (`FILE_STORAGE_PROVIDER=gcs`); local y CI siguen con Supabase Storage. La región de los buckets de producción la define el líder del proyecto.

1. **Buckets** (acceso uniforme a nivel de bucket, sin ACL por objeto):
   - `linkus-erp-documents-prod`: **privado** (prevención de acceso público activada). Guarda los PDF de los SOF; se descargan por URL firmada V4 de 60 s.
   - `linkus-erp-brand-assets-prod`: **público**. Para los logos, dale a `allUsers` el rol `roles/storage.objectViewer` en ese bucket. Si la política de la organización bloquea `allUsers`, hay que levantarla para este bucket.
   - Los límites (PDF de hasta 10 MiB; PNG/JPEG/WebP de hasta 512 KiB) los valida la aplicación, no el bucket. No hace falta configurar CORS.
2. **Cuenta de servicio:** dale `roles/storage.objectAdmin` solo sobre esos dos buckets, no sobre todo el proyecto. Firmar URLs V4 con su clave no necesita permisos extra.
3. **Variables** (Railway, en la web y en el worker; lista completa en [operacion.md](operacion.md)): `FILE_STORAGE_PROVIDER=gcs`, `GCS_BUCKET_DOCUMENTS`, `GCS_BUCKET_BRAND_ASSETS` y `GCP_SERVICE_ACCOUNT_KEY_B64`, el JSON de la clave en base64 en una sola línea (en `.env.example` está cómo generarlo). La app falla al arrancar si falta alguna.

**Probar el adaptador contra GCS real (a mano, antes del despliegue).** Nunca contra los buckets de producción.

1. Crea un bucket de prueba privado (por ejemplo en `us-east4`) y una cuenta de servicio aparte, con `roles/storage.objectAdmin` solo sobre ese bucket.
2. Exporta en tu terminal `GCP_SERVICE_ACCOUNT_KEY_B64` y `GCS_TEST_BUCKET`. `GCS_TEST_BUCKET` no existe para la app: no va en `.env.local` ni en `.env.example`.
3. Levanta y migra Supabase local (`pnpm exec supabase start` y `pnpm db:migrate`): el proyecto `integration` de Vitest tiene un globalSetup que exige Postgres, aunque esta prueba solo use GCS.
4. Corre `pnpm test:int tests/integration/storage`. Si faltan las variables, la prueba se omite; si el nombre del bucket contiene `prod` (sin distinguir mayúsculas) o coincide con `GCS_BUCKET_DOCUMENTS` o `GCS_BUCKET_BRAND_ASSETS`, falla.

### Primer SuperAdmin

```bash
pnpm admin:create-superadmin   # usa SEED_SUPERADMIN_EMAIL y SEED_DEFAULT_PASSWORD de .env.local
```

- Crea la cuenta de Auth, el usuario y la fila en `platform_admins`. Se puede correr varias veces: si el usuario ya existe, solo lo hace SuperAdmin.
- Con esa cuenta entras a `/admin/clientes` para crear clientes; cada alta invita a su primer administrador (el correo llega a Mailpit en local).
- **Producción:** el procedimiento (`railway ssh`, valor de relleno de `SEED_DEFAULT_PASSWORD`) está en [operacion.md](operacion.md#e-crear-un-cliente).
- **Fuera de local** (base remota o `NODE_ENV=production`) se niega salvo que pases `--allow-production`. En ese modo ignora `SEED_DEFAULT_PASSWORD` y pone una contraseña aleatoria que no se muestra: fíjala con «¿Olvidaste tu contraseña?» (requiere el SMTP de producción).

### Datos de demo

```bash
pnpm db:seed          # Genrent (demo), Empresa prueba y el SuperAdmin; usa SEED_SUPERADMIN_EMAIL y SEED_DEFAULT_PASSWORD
pnpm db:seed --load   # además, 5,000 solicitudes CARGA-* en Genrent (demo) para probar rendimiento
```

- Todas las cuentas usan `SEED_DEFAULT_PASSWORD`. Ninguna envía correo ni genera PDF al sembrar (el PDF se genera al descargarlo).
- **Genrent (demo)**, `genrent-demo`:

  | Persona | Correo | Rol |
  |---|---|---|
  | Ana Torres | `ana.torres@demo.linkus.pe` | admin |
  | Carlos Mendoza | `carlos.mendoza@demo.linkus.pe` | solicitante |
  | Luis Ramírez | `luis.ramirez@demo.linkus.pe` | solicitante |
  | Jhony Paredes | `jhony.paredes@demo.linkus.pe` | almacén |
  | Ruby Salas | `ruby.salas@demo.linkus.pe` | aprobador |
  | Sergio Vargas | `sergio.vargas@demo.linkus.pe` | aprobador |

  SOF-0139 aprobado (al entregarlo, FUS-0063 queda en negativo), SOF-0140 entregado, SOF-0141 pendiente en «Almacén» y SOF-0142 pendiente en «Gerencia local» (su línea 3 está en GEN-046, para mostrar «Corregir línea»).
- **Empresa prueba**, `empresa-prueba`: `admin@prueba.demo.linkus.pe` (admin, almacén y aprobador) y `solicitante@prueba.demo.linkus.pe`, con un SOF-0001 en aprobación. Sirve para comprobar el aislamiento.
- Correrlo otra vez no duplica nada: avisa y termina. Para empezar de cero: `pnpm db:reset && pnpm exec supabase seed buckets && pnpm db:seed`. Si falla a la mitad, haz lo mismo (las cuentas de Auth ya creadas chocarían).
- Las solicitudes `CARGA-*` no tienen instancia de aprobación: sirven para medir la bandeja, no para aprobarlas.
- **Fuera de local** se niega salvo con `--allow-production`; en ese modo usa igual `SEED_DEFAULT_PASSWORD` y avisa que hay que cambiarla.

### Pruebas E2E

```bash
pnpm exec supabase start && pnpm db:reset && pnpm exec supabase seed buckets && pnpm db:seed
pnpm test:e2e         # Playwright en escritorio y en celular (390×844); reutiliza pnpm dev si ya corre y siempre lanza su propio pnpm worker
```

- Las E2E corren en local con las variables de `.env.example` como referencia de nombres (los de `supabase status -o env` difieren) y `SEED_DEFAULT_PASSWORD` en el entorno. Playwright siempre lanza `pnpm worker` (`reuseExistingServer: false`): no lo tengas corriendo aparte. En CI todavía no corren: su job queda pendiente.
- La mayoría de los specs crean sus propios tenants con `tests/e2e/fixtures/auth.ts` y los borran al terminar.
- `aislamiento-demo.spec.ts` y `accesibilidad.spec.ts` leen la demo sembrada (`tests/e2e/fixtures/demo.ts`): sin `pnpm db:seed` o sin `SEED_DEFAULT_PASSWORD` fallan con «Falta la demo: corre `pnpm db:seed`». Solo leen: ninguna E2E escribe en Genrent (demo) ni en Empresa prueba.
- Supabase local limita los inicios de sesión a 30 cada 5 minutos por IP. Cada spec inicia sesión una vez por proyecto y reutiliza las cookies, pero la suite completa en ambos proyectos supera el límite: córrela por archivos (`pnpm test:e2e tests/e2e/<spec>`) o por `--project`, y espera unos minutos entre tandas si aparece el error de demasiados intentos.

### Worker (jobs)

```bash
pnpm worker        # arranca pg-boss y crea las colas (necesita Supabase local y .env.local)
```

Debe registrar `worker started` con las 4 colas. Con **Ctrl+C** se apaga limpio (`worker stopped`) y sale con 0; en Railway hace lo mismo con SIGTERM. Las colas viven en el esquema `pgboss` de la base (lo crea pg-boss solo).

## 4. Primera sesión con Claude Code

Abre la terminal en la carpeta del repo y ejecuta `claude`. Luego, en este orden:

**Prompt 1: que entienda el proyecto (sin escribir código)**
```
Lee CLAUDE.md y todo docs/. Luego dame:
1) un resumen de lo que vamos a construir en el MVP,
2) contradicciones o huecos que encuentres entre los documentos,
3) dudas que necesites resolver antes de empezar E0.
No escribas código todavía.
```

Resuelve sus dudas. Si algo cambia una decisión, pídele que actualice el documento correspondiente.

**Prompt 2: empezar**
```
/historia E0-H1
```

Después sigue con `/historia E0-H2`, `E0-H3`, etc. Usa `/estado` para ver el avance y la siguiente historia.

## 5. Ritmo de trabajo recomendado

- **Una historia por sesión.** Al terminar, revisa el PR (contra `develop`) en GitHub, haz merge y usa `/clear` antes de la siguiente.
- **Ramas:** historias desde `develop` y PR a `develop`; cuando `develop` está estable, el líder corre `/release` para abrir el PR `develop` → `main`. Detalle en `CLAUDE.md` §Ramas y PRs.
- **Modo plan** (Shift+Tab) cuando quieras ver el plan antes de que toque archivos.
- **Tú revisas cada PR**, sobre todo en E1 (seguridad), E3-H1 (numeración) y E4 (aprobaciones). Son los que más cuesta corregir después.
- **Si se equivoca dos veces en lo mismo**, agrega la regla a `CLAUDE.md` para que no vuelva a pasar.
- **Historias en paralelo** (por ejemplo, E5 y E6): abre otra sesión en un worktree aparte (`git worktree add ../modern-erp-e6 -b feat/e6-h1-stock origin/develop`) para que no choquen.
- **Lo que nunca debe hacer solo:** push a `main` o `develop`, `supabase db push` a producción, leer `.env.local`. El archivo `.claude/settings.json` lo bloquea; además, protege `main` y `develop` en GitHub (ver §7), porque un `git push` sin argumentos estando en esas ramas no se puede filtrar por permisos.

## 6. Qué trae el harness

| Archivo | Qué hace |
|---|---|
| `CLAUDE.md` | Contexto, stack, comandos y reglas que Claude Code lee en cada sesión |
| `.claude/settings.json` | Permisos (qué puede ejecutar sin preguntar y qué está bloqueado) y hooks |
| `.claude/hooks/post-edit.mjs` | Tras cada edición: Prettier + ESLint del archivo; si ESLint falla, Claude lo corrige |
| `.claude/hooks/on-stop.mjs` | Al terminar un turno con cambios de código: typecheck; si falla, Claude lo corrige |
| `.claude/agents/arquitecto.md` | Planifica una historia (no edita) |
| `.claude/agents/tester.md` | Escribe y corre las pruebas |
| `.claude/agents/revisor.md` | Revisa contra los ADR y la definición de hecha (no edita) |
| `.claude/commands/historia.md` | `/historia <ID>`: plan → código → pruebas → revisión → PR |
| `.claude/commands/revisar.md` | `/revisar`: revisión de la rama actual |
| `.claude/commands/estado.md` | `/estado`: avance del backlog |
| `.claude/commands/adr.md` | `/adr <tema>`: propone una nueva decisión de arquitectura |
| `.claude/commands/release.md` | `/release`: abre el PR `develop` → `main` con el resumen de historias (solo el líder) |
| `.github/pull_request_template.md` | Plantilla de PR con la Definición de hecha |
| `.claude/skills/` + `skills-lock.json` | Skills públicas copiadas al repo y fijadas a un commit: `codebase-design` (mattpocock), `frontend-design` (anthropics), `web-design-guidelines` (vercel-labs), `supabase-postgres-best-practices` (supabase). Llegan con el clone, sin instalar nada. Precedencia frente a los docs: `CLAUDE.md` §Skills externas |
| `.mcp.json` | Supabase (solo lectura, proyecto en la nube) y Playwright (navegador para probar la UI) |
| Plugin `modern-web-guidance@googlechrome` | Skills públicas de Google Chrome con buenas prácticas web actuales. Declarado en `.claude/settings.json` (`extraKnownMarketplaces` + `enabledPlugins`): al abrir el repo y confiar en la carpeta, Claude Code ofrece instalarlo. Para agregar otro plugin solo a este proyecto: `claude plugin install <plugin>@<marketplace> --scope project` |

## 7. Protección de ramas en GitHub

En *Settings → Branches* (o con `gh api`), para `main` y `develop`:
- Rama por defecto del repo: `develop` (así los PRs apuntan ahí sin pensarlo).
- Requerir PR antes de hacer merge, con al menos 1 aprobación; bloquear push directo y force-push.
- Requerir que pasen los checks del CI (`.github/workflows/ci.yml`): **`checks`** (lint, formato, typecheck, pruebas unitarias y build) e **`integration`** (Postgres de Supabase local, migraciones y pruebas de integración). En *Settings → Branches → Require status checks*, búscalos después del primer PR que los ejecute.
- En `main`, solo el líder puede hacer merge.

La implementación la hace la sesión principal de Claude Code; los subagentes la apoyan en planificar, probar y revisar.

**MCP de Supabase:** solo sirve cuando exista el proyecto en la nube. Exporta `SUPABASE_PROJECT_REF` y `SUPABASE_ACCESS_TOKEN` (token personal de supabase.com → Account → Access Tokens) en tu terminal antes de abrir `claude`. Mientras tanto, Claude Code trabaja con la base local por la CLI.
