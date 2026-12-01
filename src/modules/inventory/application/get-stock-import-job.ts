// Estado y resultado de un trabajo de importación de stock (E6-H2, inventory.manage). `stalled` se
// calcula al leer: un trabajo que lleva más de 5 minutos pendiente es uno que nadie tomó.
import type { z } from 'zod';

import { requirePermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';
import { NotFoundError } from '@/shared/errors';

import type { inputSchema, outputSchema } from '../contracts/get-stock-import-job';
import { rowErrorSchema, stockImportSummarySchema } from '../contracts/import-stock';

import type { StockImportQueryDeps } from './import-ports';

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

export const STOCK_IMPORT_STALL_MS = 5 * 60 * 1000;

function failureReasonOf(summary: unknown): string | null {
  if (typeof summary !== 'object' || summary === null || !('failureReason' in summary)) return null;
  return typeof summary.failureReason === 'string' ? summary.failureReason : null;
}

export async function getStockImportJob(
  ctx: Ctx,
  input: Input,
  deps: StockImportQueryDeps,
): Promise<Output> {
  requirePermission(ctx, 'inventory.manage');
  const job = await deps.importJobs.findById(ctx.tenantId, input.id);
  if (!job || job.kind !== 'stock') throw new NotFoundError({ message: 'Import job not found' });

  const summary = stockImportSummarySchema.safeParse(job.summary);
  const errors = rowErrorSchema.array().safeParse(job.errors);
  return {
    id: job.id,
    status: job.status,
    stalled:
      job.status === 'pending' &&
      deps.clock.now().getTime() - job.createdAt.getTime() > STOCK_IMPORT_STALL_MS,
    summary: job.status === 'completed' && summary.success ? summary.data : null,
    failureReason: job.status === 'failed' ? (failureReasonOf(job.summary) ?? 'unexpected') : null,
    errors: errors.success ? errors.data : [],
    createdAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
  };
}
