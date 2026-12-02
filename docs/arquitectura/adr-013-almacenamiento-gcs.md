# ADR-013 – Archivos en Google Cloud Storage

**Fecha:** 2 dic 2026 · **Estado:** aceptada

## Contexto
Hoy los archivos viven en Supabase Storage (ADR-003): los PDF de los SOF en el bucket privado `documents` (ADR-009) y los logos de los clientes en el bucket público `brand-assets` (E1-H5). El acceso pasa por los puertos `FileStorage` y `PublicFileStorage` (`src/shared/ports/file-storage.ts`), con un solo adaptador, `src/shared/adapters/supabase-file-storage.ts`, que la composición (`src/composition/documents.ts` y `brand-storage.ts`) arma por bucket.

El líder del proyecto decidió que en producción los archivos van a Google Cloud Storage. Ya existen los buckets `linkus-erp-documents-prod` (privado) y `linkus-erp-brand-assets-prod` (público) y una cuenta de servicio. La web y el worker corren en Railway (US East) y la base en Supabase (us-east-1).

Dos cosas que hoy resuelve Supabase y GCS no:
- **Límites por bucket.** `supabase/config.toml` limita `documents` a PDF de hasta 10 MiB y `brand-assets` a PNG/JPEG/WebP de hasta 512 KiB. GCS no tiene límites de tamaño ni de tipo por bucket.
- **Desarrollo local.** Supabase Storage corre con `supabase start`; GCS no tiene un equivalente local oficial.

La base guarda solo la clave del archivo (`files.storage_path` y el `logoPath` de la marca del tenant), nunca la URL: la URL pública o firmada se arma al leer. Cambiar de proveedor no obliga a migrar datos de la base.

## Opciones

### A. Segundo adaptador detrás de los mismos puertos, elegido por variable de entorno (recomendada)
`gcs-file-storage.ts` implementa `PublicFileStorage` con `@google-cloud/storage`. La composición elige el adaptador según `FILE_STORAGE_PROVIDER` (`supabase` por defecto; `gcs` en producción). Local y CI siguen con Supabase Storage.
- **Ventajas:** no cambia ningún módulo, caso de uso ni puerto. Local y CI quedan como están, sin credenciales ni Docker extra. Es el patrón de ADR-001: el SDK vive solo en `src/shared/adapters/`.
- **Desventajas:** dos adaptadores que deben comportarse igual. GCS solo se prueba de verdad con credenciales; en CI y local, solo con un cliente falso.
- **Backend separado (ADR-001):** el adaptador y el puerto se mueven tal cual. **Multi-cliente:** el aislamiento sigue dado por la ruta `${tenantId}/${key}`, validada en el adaptador.

### B. GCS en todos los entornos, con un emulador local (fake-gcs-server)
Un solo adaptador; en local un contenedor que imita GCS.
- **Ventajas:** el mismo código en todos lados.
- **Desventajas:** otro contenedor en `supabase start` y en CI. El emulador no firma URLs V4 de verdad ni aplica IAM, así que igual no prueba lo importante. Hay que rehacer `arranque.md` y los E2E (descarga del PDF, logos).
- **Backend separado / multi-cliente:** igual que A.

### C. Seguir con Supabase Storage en producción
- **Ventajas:** cero trabajo.
- **Desventajas:** contradice la decisión de infraestructura ya tomada y los buckets ya creados. Descartada.

## Decisión
Opción A.

1. **Adaptador.** `src/shared/adapters/gcs-file-storage.ts` exporta `createGcsFileStorage({ bucket, cacheControlSeconds, privateCache?, limits, serviceAccountKeyB64?, storage? })`, que devuelve `PublicFileStorage`. `serviceAccountKeyB64?` (la clave de la cuenta de servicio, que pasa la composición) se decodifica al primer uso. `privateCache?` agrega `private` al Cache-Control. `storage?` es un cliente inyectable para las pruebas unitarias, como `client?` en el adaptador de Supabase. `@google-cloud/storage` solo se importa ahí (regla 2 de CLAUDE.md).
2. **Rutas.** Mismo formato `${tenantId}/${key}`. `objectPath` pasa de `supabase-file-storage.ts` a `src/shared/adapters/storage-path.ts`, compartido por los dos adaptadores.
3. **Operaciones**, con el mismo contrato que hoy:
   - `put`: sube con la precondición `ifGenerationMatch: 0`, así que falla si el objeto ya existe.
   - `upsert`: sobrescribe.
   - `get`: descarga; un 404 devuelve `null`.
   - `remove`: borra; si el objeto no existe, no falla (igual que Supabase).
   - `getSignedUrl`: URL firmada **V4**, acción `read`, que vence en `expiresInSeconds` (60 s para el PDF, `SIGNED_URL_SECONDS`). Con `downloadName`, agrega `responseDisposition: attachment; filename="…"; filename*=UTF-8''…`.
   - `publicUrl`: `https://storage.googleapis.com/<bucket>/<ruta codificada>`. El bucket público se abre por IAM (`allUsers` con `roles/storage.objectViewer`) y usa acceso uniforme, sin ACL por objeto.
   - Cada subida fija `contentType` y `Cache-Control`: `max-age=31536000` (un año, sin `immutable`) para los logos; `private, max-age=60` para los PDF en GCS (`privateCache`). Local/Supabase no cambia.
4. **Límites en la aplicación.** Cada bucket lógico declara sus límites en la composición:
   - `documents`: `application/pdf`, hasta 10 MiB.
   - `brand-assets`: `image/png`, `image/jpeg` e `image/webp`, hasta 512 KiB.

   Los dos adaptadores los validan antes de subir con un `assertWithinLimits` compartido. Si se pasan, lanzan un error técnico, que no llega al usuario. Es una última barrera: el dominio ya valida el logo con `MAX_LOGO_BYTES`, y un PDF que se pase hace fallar el job. En Supabase, el límite del bucket en `config.toml` se mantiene como segunda barrera.
5. **Selección por entorno.** Un nuevo `src/composition/file-storage.ts` con `createFileStorage('documents' | 'brand-assets')` lee `FILE_STORAGE_PROVIDER`:
   - con `supabase` (o sin la variable), usa los buckets `documents` y `brand-assets`;
   - con `gcs`, usa `GCS_BUCKET_DOCUMENTS` y `GCS_BUCKET_BRAND_ASSETS`.

   `documents.ts` y `brand-storage.ts` pasan a usarlo. Ningún módulo se entera del cambio.
6. **Variables (`src/env.ts` y `.env.example`).**
   - `FILE_STORAGE_PROVIDER`: `supabase` o `gcs`, opcional y `supabase` por defecto.
   - Si es `gcs`, son obligatorias `GCP_SERVICE_ACCOUNT_KEY_B64` (JSON de la cuenta de servicio en base64), `GCS_BUCKET_DOCUMENTS` y `GCS_BUCKET_BRAND_ASSETS`. La validación falla al arrancar si falta alguna.
   - La clave se decodifica al crear el cliente, que es perezoso y solo de servidor. Nunca se registra en logs.
7. **Pruebas.**
   - Unitarias del adaptador, con un cliente falso: rutas, precondición de `put`, 404 → `null`, opciones de la URL firmada y límites.
   - Integración contra GCS real, que se omite si no están `GCP_SERVICE_ACCOUNT_KEY_B64` y `GCS_TEST_BUCKET`, igual que hoy las de Storage sin `SUPABASE_SERVICE_ROLE_KEY`. **Nunca contra los buckets de producción.**
   - CI y E2E siguen con Supabase Storage.

## Consecuencias
- **Dependencia nueva:** `@google-cloud/storage`. En ADR-003, la fila «Archivos» pasa a «Supabase Storage (local y CI) · Google Cloud Storage (producción), solo dentro de los adaptadores de `FileStorage`».
- **`docs/setup/arranque.md`:** los pasos de buckets de producción pasan del Dashboard de Supabase a GCS (nombres, privado o público, IAM de la cuenta de servicio). Los pasos locales no cambian.
- **Cuenta de servicio:** se recomienda darle permisos solo sobre esos dos buckets (`roles/storage.objectAdmin` por bucket), no sobre todo el proyecto de GCP. Firmar URLs V4 con la clave de la cuenta no necesita permisos extra.
- **CORS:** el navegador no sube ni lee por `fetch` directo a GCS: la descarga del PDF es una redirección y el logo es un `<img>`. No hace falta configurar CORS en los buckets.
- **Datos existentes:** si producción ya tuviera archivos en Supabase Storage, habría que copiarlos a GCS con la misma ruta. Hoy no los hay porque no ha habido despliegue (E7-H3).
- **Riesgo:** los dos adaptadores pueden divergir. Lo mitigan las pruebas unitarias con el mismo contrato y la integración con GCS real cuando hay credenciales.
