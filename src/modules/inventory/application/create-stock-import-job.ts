// Confirmar la importación del stock inicial (E6-H2, inventory.manage): recibe las filas que el
// servidor acaba de leer del archivo (el cliente nunca manda filas), las valida de nuevo, guarda las
// filas SIN validar en el payload del trabajo y lo encola después del commit. Si el encolado falla,
// el trabajo queda pendiente (la pantalla lo muestra como "no se pudo iniciar").
import type { z } from 'zod';

import { requirePermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';
import { ValidationError } from '@/shared/errors';

import type { inputSchema, outputSchema } from '../contracts/confirm-stock-import';
import { STOCK_IMPORT_LIMITS } from '../domain/initial-stock';

import type { StockImportCreateDeps } from './import-ports';
import { validateStockImport } from './validate-stock-import';

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

/** Tiempo máximo que un trabajo encolado puede repetirse con la misma clave (no se reintenta). */
const SINGLETON_SECONDS = 3600;

export async function createStockImportJob(
  ctx: Ctx,
  input: Input,
  deps: StockImportCreateDeps,
): Promise<Output> {
  requirePermission(ctx, 'inventory.manage');
  const validation = await validateStockImport(ctx, input.rows, deps);
  if (validation.resolved.length === 0) {
    throw new ValidationError({
      reason: 'no_valid_rows',
      message: 'Import file has no valid rows',
    });
  }

  const payload = { rows: input.rows };
  // El tamaño en bytes del JSON (no del archivo): un tope para que la fila de import_jobs no crezca.
  if (Buffer.byteLength(JSON.stringify(payload)) > STOCK_IMPORT_LIMITS.maxPayloadBytes) {
    throw new ValidationError({ reason: 'file_too_large', message: 'Import payload too large' });
  }

  const { id } = await deps.importJobs.create(ctx.tenantId, {
    kind: 'stock',
    createdBy: ctx.userId,
    payload,
  });

  deps.afterCommit(async () => {
    await deps.queue.enqueue(
      'inventory.import-stock',
      { tenantId: ctx.tenantId, userId: ctx.userId, jobId: id, requestId: ctx.requestId },
      { singletonKey: id, singletonSeconds: SINGLETON_SECONDS },
    );
    return { queued: true };
  });
  return { jobId: id, queued: false };
}
