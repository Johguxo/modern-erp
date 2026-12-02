# ADR-009 – Documentos: el PDF del SOF y la composición compartida

**Fecha:** 28 nov 2026 · **Estado:** aceptada

## Contexto
E5-H1 pide el PDF del SOF. Debe generarse en el worker al aprobarse, regenerarse si hay correcciones y descargarse desde la pantalla 3, con una vista previa para borradores. El worker necesita leer el detalle del SOF con la misma visibilidad que la web, que se compone con el motor de aprobaciones (ADR-008). Pero el worker no puede importar de `src/app`, porque arrastraría Next.js.

## Decisión
1. **Módulo `documents`** (`src/modules/documents`) con la tabla `files`. Esa tabla es solo de insert y select: cada generación agrega una fila nueva con `source_version`, que es la versión del SOF de la que salió.
2. **Plantilla:** la plantilla y el renderer viven en `src/ui/pdf` y son el único lugar donde se puede importar `@react-pdf/*` (regla de ESLint). La fuente es Helvetica integrada.
3. **Disparo:** `requests` no importa `documents`. Pide el PDF por el puerto `PdfScheduler`, que se implementa con `afterCommit` al encolar `documents.render-pdf`. Lo llaman `decideRequest`, cuando el resultado es `approved`, `correctLine`, cuando el SOF sigue aprobado, y `deliverRequest` (E6-H3), con la versión que queda tras entregar.
4. **Job:** `singletonKey pdf:{id}:{version}`, 3 reintentos con backoff. El handler da por terminados los `DomainError` (no se reintentan) y relanza solo los errores técnicos. Arma el ctx con quien aprobó o corrigió. Si esa persona ya no es miembro activo, el PDF de esa versión no se guarda y queda un log `error`; la descarga lo cubre (punto 6).
5. **Composición compartida** en `src/composition/`. La usan la web (`src/app/_lib`) y el worker. Ahí vive el armado de `requests` y `approvals` para leer el detalle, sin depender de globales de Next. `src/composition` y `src/worker*.ts` no importan de `src/app` (regla de ESLint).
6. **Descarga:** `GET /solicitudes/[id]/pdf`, con la misma visibilidad que el detalle (lo ajeno da 404); funciona en solo lectura.
   - `approved` o `delivered` con un archivo de la versión vigente: redirige a una URL firmada de 60 s.
   - Cualquier otro caso: lo genera al vuelo como adjunto, con marca de agua según el estado: «BORRADOR» en borrador, en aprobación o con cambios pedidos; «RECHAZADO»; «ANULADO»; sin marca si está aprobado o entregado.
7. **Storage:** bucket privado `documents`, con la clave `{tenantId}/request/{id}/sof-v{version}.pdf` y una caché corta.

## Consecuencias
- Las historias que suban la `version` de un SOF aprobado deben pedir el PDF con `PdfScheduler`, por ejemplo la entrega (E6); si no, la descarga lo genera al vuelo.
- **Riesgos aceptados en el MVP:**
  - el render ocurre dentro de la transacción del tenant;
  - Helvetica no cubre CJK ni símbolos fuera de WinAnsi; antes de Hong Kong hay que registrar Inter o Noto;
  - si el proceso muere entre el commit y el encolado, no hay job, y lo cubre la descarga al vuelo.
- **Producción:** el bucket `documents` se crea a mano y **privado** (ver `docs/setup/arranque.md`).
