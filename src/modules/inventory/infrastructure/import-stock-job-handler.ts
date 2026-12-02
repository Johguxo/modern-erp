// Consumidor de la cola `inventory.import-stock` (E6-H2). Reconstruye el Ctx desde la base (no hay
// sesión) y hace la validación, los movimientos y el cierre del trabajo en UNA transacción
// withTenant. Nunca relanza: ante cualquier error el trabajo queda `failed` (y los movimientos se
// revierten con la transacción) y el job de la cola termina bien (sin reintentos). El contenido del
// archivo nunca va a los logs: de un error solo se registra su nombre y SQLSTATE.
import { z } from 'zod';

import { pgErrorCode, withTenant } from '@/db';
import { createSessionServices, resolveJobCtx } from '@/modules/identity';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';
import type { JobHandler } from '@/shared/ports/job-queue';
import type { Logger } from '@/shared/ports/logger';

import {
  failStockImportJob,
  processStockImportJob,
  type StockImportFailure,
} from '../application/process-stock-import-job';

import { createStockImportProcessDeps } from './import-deps';

/** Razón guardada en el trabajo (no es un `reason` de error de usuario). */
const UNEXPECTED: StockImportFailure = 'unexpected';

/** Lo que el caso de uso de confirmar manda a la cola. */
const queuePayloadSchema = z.object({
  tenantId: z.uuid(),
  userId: z.uuid(),
  jobId: z.uuid(),
  requestId: z.string().optional(),
});

function safeError(error: unknown): { errorName: string; pgCode: string | undefined } {
  return {
    errorName: error instanceof Error ? error.name : typeof error,
    pgCode: pgErrorCode(error),
  };
}

export function createStockImportJobHandler(options: { logger: Logger }): JobHandler {
  return async (job) => {
    const logger = options.logger.child({ queueJobId: job.id, queue: 'inventory.import-stock' });
    const parsed = queuePayloadSchema.safeParse(job.payload);
    if (!parsed.success) {
      logger.error({}, 'stock import job ignored: invalid queue payload');
      return;
    }
    const { tenantId, userId, jobId } = parsed.data;
    const scope = { tenantId, userId };
    const log = logger.child({ importJobId: jobId, tenantId });
    const client = UNKNOWN_CLIENT;

    try {
      const ctx = await resolveJobCtx(
        { userId, tenantId, requestId: parsed.data.requestId ?? job.id },
        createSessionServices(),
      );
      const outcome = await withTenant(scope, (tx) =>
        processStockImportJob(
          ctx,
          { tenantId, jobId },
          createStockImportProcessDeps(tx, { client }),
        ),
      );
      log.info(
        {
          status: outcome.status,
          ...(outcome.status === 'failed' ? { reason: outcome.reason } : {}),
        },
        'stock import job finished',
      );
    } catch (error) {
      log.error({ ...safeError(error), err: error }, 'stock import job failed');
      try {
        await withTenant(scope, (tx) =>
          failStockImportJob(
            { tenantId, jobId, reason: UNEXPECTED },
            createStockImportProcessDeps(tx, { client }),
          ),
        );
      } catch (markError) {
        log.error(safeError(markError), 'stock import job could not be marked as failed');
      }
    }
  };
}
