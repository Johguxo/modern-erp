# E7 · Calidad, demo y despliegue

### E7-H1 · Datos de demo
**Criterios de aceptación**
- [x] `pnpm db:seed` crea lo descrito en `docs/dominio/modelo-datos.md` §Datos semilla, incluyendo los documentos del prototipo (SOF-0142, SOF-0141, SOF-0139 en distintos estados) para la demo.
- [x] Usuarios de prueba por rol con contraseñas de `SEED_DEFAULT_PASSWORD`; nunca se ejecuta en producción salvo con `--allow-production`.
- [x] Opción `--load` que genera 5,000 solicitudes para probar rendimiento.

> Hecho (E7-H1): los SOF se crean con los casos de uso reales, así que tienen instancia, eventos y movimientos (cierra la limitación anotada en E6-H3). Nombres y correos `@demo.linkus.pe` inventados; el PO puede cambiarlos en `src/composition/seed/demo-data.ts`. Con `--allow-production` las cuentas usan `SEED_DEFAULT_PASSWORD` (hay que cambiarla). Las `CARGA-*` no tienen instancia de aprobación.

Estado: en revisión · Issue: [#31](https://github.com/Johguxo/modern-erp/issues/31)

### E7-H2 · Suite E2E de la demo
**Criterios de aceptación**
- [x] Playwright cubre los 6 criterios de éxito de `docs/producto/prd-mvp.md` §5, en escritorio y en viewport de celular (390×844).
- [x] Prueba de aislamiento: un usuario de "Empresa prueba" no ve nada de Genrent (lista y URL directa → 404).
- [x] Revisión de accesibilidad básica con `@axe-core/playwright` en las pantallas 1–3 sin errores graves.

| Criterio del PRD §5 | Spec |
|---|---|
| 1. SOF con 3 ítems y total automático | `solicitudes.spec.ts` |
| 2. Corregir el equipo de una línea conservando las firmas | `corregir-linea.spec.ts` |
| 3. Aprobar desde el celular con el enlace del correo | `correos-aprobacion.spec.ts` (sin scroll horizontal y botón ≥ 44 px) |
| 4. PDF con número y firmas | `aprobar-sof.spec.ts` (descarga `SOF-0001.pdf` y firmas en la línea de tiempo) |
| 5. La entrega baja el stock | `entregar-sof.spec.ts` |
| 6. Aislamiento entre empresas | `aislamiento-demo.spec.ts` (contra la demo sembrada) |
| Accesibilidad (axe) en las pantallas 1–3 | `accesibilidad.spec.ts` (contra la demo sembrada) |

> Hecho (E7-H2): los dos specs de la demo leen lo que dejó `pnpm db:seed` y fallan con «Falta la demo…» si no está; ninguna E2E escribe en Genrent (demo) ni en Empresa prueba. axe revisa WCAG 2.1 A/AA y falla con violaciones `serious`/`critical`; corrigió un enlace de las migas del editor (subrayado). Las E2E corren en local (`docs/setup/arranque.md` §Pruebas E2E); su job en CI queda pendiente.

Estado: en revisión · Issue: [#32](https://github.com/Johguxo/modern-erp/issues/32)

### E7-H5 · Archivos en Google Cloud Storage
> Va antes de E7-H3: producción guarda los archivos en GCS ([ADR-013](../arquitectura/adr-013-almacenamiento-gcs.md)).

**Criterios de aceptación**
- [x] `src/shared/adapters/gcs-file-storage.ts` implementa `FileStorage` y `PublicFileStorage` con `@google-cloud/storage`, con la misma ruta `${tenantId}/${key}` que el adaptador de Supabase.
- [x] Las URLs firmadas son V4, vencen en 60 s y usan `downloadName` como `Content-Disposition`.
- [x] El adaptador se elige con `FILE_STORAGE_PROVIDER` (`supabase` por defecto, `gcs` en producción). Local y CI siguen con Supabase Storage.
- [x] Variables `GCP_SERVICE_ACCOUNT_KEY_B64`, `GCS_BUCKET_DOCUMENTS` y `GCS_BUCKET_BRAND_ASSETS`, obligatorias con `gcs`, en `src/env.ts` y `.env.example`.
- [x] Los adaptadores validan los límites de cada bucket: PDF de hasta 10 MB y logos PNG/JPEG/WebP de hasta 512 KB.
- [x] `docs/setup/arranque.md`: los pasos de buckets de producción pasan de Supabase a GCS.
- [x] Las pruebas de integración contra GCS se omiten si no hay credenciales y nunca usan los buckets de producción.

Estado: en revisión · Issue: [#75](https://github.com/Johguxo/modern-erp/issues/75)

### E7-H3 · Despliegue en Railway
**Criterios de aceptación**
- [ ] Proyecto Supabase de producción con migraciones aplicadas por CI (job manual `deploy-db`).
- [ ] Railway: servicio `web` (`pnpm build && pnpm start`) y servicio `worker` (`pnpm worker`), con variables de entorno de producción.
- [ ] Dominio `app.linkus.pe` (o el que se defina) con HTTPS.
- [ ] Sentry configurado en web y worker; logs estructurados.
- [ ] Respaldo diario de la base confirmado en Supabase.
- [x] `docs/setup/operacion.md` con cómo desplegar, revertir y crear un cliente nuevo.

**Parte A (E7-H3a), sin credenciales.** Hecho: workflow manual `.github/workflows/deploy-db.yml` (solo desde `main`, con `confirm`, environment `production`); configuración de Railway en `railway/web.json` y `railway/worker.json`; `docs/setup/operacion.md` (mapa y variables por servicio, primer despliegue, rutina, revertir, crear cliente, `deploy-db`); `arranque.md` (región us-east-1 y referencias) y la fila «Despliegue» de ADR-003.
**Parte B, código de Sentry (E7-H3b), hecho:** `@sentry/node` en web y worker detrás del puerto `ErrorReporter`, con depurado de datos, `pnpm ops:sentry-check` y la ADR-014. Sin `SENTRY_DSN` no se activa. Falta que el líder cree la cuenta y cargue el DSN (`docs/setup/operacion.md`, sección G).
**Parte B (pendiente, necesita al líder y credenciales):** cargar el secreto `DATABASE_URL_ADMIN` en el environment `production` y correr `deploy-db` por primera vez; crear el proyecto de Supabase de producción y la contraseña de `app_user`; crear los servicios en Railway, cargar las variables y desplegar; dominio con HTTPS; cargar `SENTRY_DSN` y correr `pnpm ops:sentry-check`; confirmar el respaldo diario; verificar el apagado limpio del worker con SIGTERM; crear el SuperAdmin.

Estado: en curso · Issue: [#33](https://github.com/Johguxo/modern-erp/issues/33)

### E7-H4 · Puesta en marcha con Genrent
**Criterios de aceptación**
- [ ] Tenant Genrent creado desde la consola, con sus usuarios reales, catálogo, equipos y stock importados de sus archivos.
- [ ] Política de aprobación configurada según sus respuestas.
- [x] Guía de uso de 1 página por rol (solicitante, almacén, aprobador, admin).

> Hecho (guías): las cuatro guías de 1 página están en `docs/guias/` (marcador `[URL de LinkUs]` por reemplazar y exportar a PDF para entregar). Quedan pendientes los otros dos criterios, que necesitan datos de Genrent.

Estado: en curso · Issue: [#34](https://github.com/Johguxo/modern-erp/issues/34)
