// Consumidor de la cola `documents.render-pdf` (E5-H1). No hay sesión: reconstruye el Ctx del
// usuario que actuó (como `catalog.import`) y corre generateSofPdf en una transacción withTenant.
// Errores de datos (payload inválido, usuario o SOF que ya no existen) se registran y el job termina
// bien: reintentarlos no los arregla. Los demás (Storage, base, render) se relanzan para que la cola
// reintente con retraso creciente (QUEUE_POLICIES).
import { pgErrorCode, type DbTransaction, withTenant } from '@/db';
import { createSessionServices, resolveJobCtx } from '@/modules/identity';
import { NotFoundError } from '@/shared/errors';
import type { JobHandler } from '@/shared/ports/job-queue';
import type { Logger } from '@/shared/ports/logger';

import { generateSofPdf } from '../application/generate-sof-pdf';
import type { GenerateSofPdfDeps } from '../application/ports';
import { renderPdfPayloadSchema } from '../contracts/sof-pdf';

export interface RenderPdfJobOptions {
  readonly logger: Logger;
  /** Arma las dependencias sobre la transacción (la composición compartida con la web). */
  readonly deps: (tx: DbTransaction) => GenerateSofPdfDeps;
}

export function createRenderPdfJobHandler(options: RenderPdfJobOptions): JobHandler {
  return async (job) => {
    const logger = options.logger.child({ queueJobId: job.id, queue: 'documents.render-pdf' });
    const parsed = renderPdfPayloadSchema.safeParse(job.payload);
    if (!parsed.success) {
      logger.error({}, 'render-pdf job ignored: invalid queue payload');
      return;
    }
    const { tenantId, userId, requestId, version } = parsed.data;
    const log = logger.child({ tenantId, requestId, version });

    const ctx = await resolveJobCtx(
      { userId, tenantId, requestId: job.id },
      createSessionServices(),
    );
    if (!ctx) {
      log.warn({}, 'render-pdf job ignored: user has no access to the tenant');
      return;
    }

    try {
      const outcome = await withTenant(ctx, (tx) =>
        generateSofPdf(ctx, { requestId }, options.deps(tx)),
      );
      log.info({ ...outcome }, 'render-pdf job finished');
    } catch (error) {
      if (error instanceof NotFoundError) {
        log.warn({}, 'render-pdf job ignored: request not found');
        return;
      }
      log.error(
        {
          errorName: error instanceof Error ? error.name : typeof error,
          pgCode: pgErrorCode(error),
        },
        'render-pdf job failed, will retry',
      );
      throw error;
    }
  };
}
