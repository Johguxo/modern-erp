// Cableado real de la descarga del PDF (E5-H1): la sesión sale de las cookies del request y el PDF se
// arma en una transacción withTenant (RLS) con la composición compartida con el worker.
import { headers } from 'next/headers';

import { documentsExtras } from '@/composition/documents';
import { withTenant } from '@/db';
import { createGetSofPdfDeps, getSofPdf } from '@/modules/documents';
import { cryptoIdGenerator } from '@/shared/adapters/crypto-id-generator';
import { getLogger } from '@/shared/adapters/pino-logger';
import { systemClock } from '@/shared/adapters/system-clock';
import { REQUEST_ID_HEADER, resolveRequestId } from '@/shared/request-id';

import { sessionCtxResolver } from './session';
import { createSofPdfRoute } from './sof-pdf';

/**
 * El handler se arma en la primera petición, no al importar el módulo: `next build` evalúa la ruta al
 * recolectar los datos de las páginas y `getLogger()` valida el entorno (en CI no hay `.env.local`).
 */
export function productionSofPdfRoute(): ReturnType<typeof createSofPdfRoute> {
  let route: ReturnType<typeof createSofPdfRoute> | undefined;
  return (request, context) => {
    route ??= buildRoute();
    return route(request, context);
  };
}

function buildRoute() {
  const logger = getLogger();
  return createSofPdfRoute({
    logger,
    resolveCtx: async () => {
      const requestHeaders = await headers();
      return sessionCtxResolver({
        headers: requestHeaders,
        requestId: resolveRequestId(requestHeaders.get(REQUEST_ID_HEADER), cryptoIdGenerator),
      });
    },
    getPdf: (ctx, id) =>
      withTenant(ctx, (tx) =>
        getSofPdf(
          ctx,
          { id },
          createGetSofPdfDeps(
            tx,
            documentsExtras(tx, {
              clock: systemClock,
              logger: logger.child({ requestId: ctx.requestId, tenantId: ctx.tenantId }),
            }),
          ),
        ),
      ),
  });
}
