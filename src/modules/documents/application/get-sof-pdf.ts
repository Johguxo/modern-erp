// Descargar el PDF de un SOF (E5-H1). Misma visibilidad que el detalle (404 si no lo ve).
//   - Estado final con archivo de la versión vigente: URL firmada de corta duración.
//   - Cualquier otro caso: se genera al vuelo, con la marca de agua del estado. Si el SOF está
//     aprobado y no hay archivo vigente (job pendiente o fallido, o aprobado antes del despliegue),
//     se registra un aviso y la descarga sale igual, sin marca; no se encola nada.
import type { Ctx } from '@/shared/context';

import { pdfDownloadName } from '../domain/file';
import { deliveryFor, isStoredStatus } from '../domain/sof-pdf';

import type { GetSofPdfDeps } from './ports';
import { renderSof } from './render-sof';

/** Vida de la URL firmada: lo justo para que el navegador la siga. */
export const SIGNED_URL_SECONDS = 60;

export type GetSofPdfOutput =
  | { readonly kind: 'redirect'; readonly url: string }
  | { readonly kind: 'inline'; readonly body: Uint8Array; readonly fileName: string };

export async function getSofPdf(
  ctx: Ctx,
  input: { readonly id: string },
  deps: GetSofPdfDeps,
): Promise<GetSofPdfOutput> {
  const source = await deps.source.load(ctx, input.id);
  const fileName = pdfDownloadName(source.number);
  const files = await deps.files.listByEntity(ctx.tenantId, 'request', source.id);
  const plan = deliveryFor(source, files);

  if (plan.mode === 'signed_url') {
    try {
      const url = await deps.storage.getSignedUrl({
        tenantId: ctx.tenantId,
        key: plan.file.storagePath,
        expiresInSeconds: SIGNED_URL_SECONDS,
        downloadName: fileName,
      });
      return { kind: 'redirect', url };
    } catch (error) {
      // El archivo registrado ya no está en Storage: se genera al vuelo en vez de fallar.
      deps.logger.warn(
        { err: error, requestId: source.id, version: source.version },
        'sof pdf signed url failed, rendering on the fly',
      );
    }
  } else if (isStoredStatus(source.status)) {
    deps.logger.warn(
      { requestId: source.id, version: source.version },
      'sof pdf missing for approved request, rendering on the fly',
    );
  }

  const body = await renderSof(ctx, source, deps);
  return { kind: 'inline', body, fileName };
}
