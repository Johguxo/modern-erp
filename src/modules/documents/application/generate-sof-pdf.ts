// Generar y guardar el PDF de un SOF aprobado (E5-H1, lo ejecuta el worker):
//   1. lee el SOF con las reglas de visibilidad de requests (404 si no existe);
//   2. solo `approved` y `delivered` se guardan: en otro estado el job ya no aplica;
//   3. si ya hay un archivo de la versión vigente no hace nada (idempotente);
//   4. renderiza, sube con upsert (un reintento tras subir y antes de registrar es seguro) y
//      registra la fila en `files`. Si otro worker registró la misma ruta, se respeta esa fila.
import type { Ctx } from '@/shared/context';

import { currentPdf, PDF_MIME, pdfKey } from '../domain/file';
import { isStoredStatus } from '../domain/sof-pdf';

import type { GenerateSofPdfDeps } from './ports';
import { renderSof } from './render-sof';

export type GenerateSofPdfOutcome =
  | { readonly status: 'generated'; readonly version: number; readonly sizeBytes: number }
  | { readonly status: 'exists'; readonly version: number }
  | { readonly status: 'skipped'; readonly reason: 'status' };

export async function generateSofPdf(
  ctx: Ctx,
  input: { readonly requestId: string },
  deps: GenerateSofPdfDeps,
): Promise<GenerateSofPdfOutcome> {
  const source = await deps.source.load(ctx, input.requestId);
  if (!isStoredStatus(source.status)) return { status: 'skipped', reason: 'status' };

  const existing = await deps.files.listByEntity(ctx.tenantId, 'request', source.id);
  if (currentPdf(existing, source.version)) return { status: 'exists', version: source.version };

  const body = await renderSof(ctx, source, deps);
  const key = pdfKey(source.id, source.version);
  await deps.storage.upsert({ tenantId: ctx.tenantId, key, body, contentType: PDF_MIME });
  await deps.files.insert(ctx.tenantId, {
    entityType: 'request',
    entityId: source.id,
    kind: 'pdf',
    storagePath: key,
    mimeType: PDF_MIME,
    sizeBytes: body.byteLength,
    sourceVersion: source.version,
    createdBy: ctx.userId,
  });
  return { status: 'generated', version: source.version, sizeBytes: body.byteLength };
}
