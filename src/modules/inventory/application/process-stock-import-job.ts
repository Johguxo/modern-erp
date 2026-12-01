// Procesa un trabajo de stock inicial (E6-H2) dentro de UNA transacción withTenant del worker:
// bloquea el trabajo, toma el lock del tenant, vuelve a validar (otro trabajo pudo registrar stock
// antes), registra los movimientos `initial` por lotes con `inventory.recordMovement`, guarda el
// resumen y los errores, borra el payload y escribe un solo evento de auditoría. Si algo lanza, la
// transacción se revierte entera (ni un movimiento queda) y el handler deja el trabajo en `failed`
// (sin reintentos).
import { recordAudit } from '@/modules/identity';
import { hasPermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';

import { stockImportPayloadSchema, type StockImportSummary } from '../contracts/import-stock';
import { STOCK_IMPORT_LIMITS, stockMovementKey } from '../domain/initial-stock';

import type { StockImportProcessDeps } from './import-ports';
import { recordMovement } from './record-movement';
import { validateStockImport } from './validate-stock-import';

export type StockImportOutcome =
  | { readonly status: 'completed'; readonly summary: StockImportSummary }
  | { readonly status: 'failed'; readonly reason: string }
  | { readonly status: 'skipped' };

/** El trabajo no se pudo procesar por una razón conocida (se guarda en el resumen). */
export const STOCK_IMPORT_FAILURES = [
  'not_allowed',
  'tenant_read_only',
  'invalid_payload',
  'unexpected',
] as const;
export type StockImportFailure = (typeof STOCK_IMPORT_FAILURES)[number];

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

/**
 * `ctx` es null si el usuario que creó el trabajo ya no está activo en la empresa
 * (resolveJobCtx): el trabajo termina `failed` con `not_allowed`.
 */
export async function processStockImportJob(
  ctx: Ctx | null,
  input: { readonly tenantId: string; readonly jobId: string },
  deps: StockImportProcessDeps,
): Promise<StockImportOutcome> {
  const { tenantId, jobId } = input;
  const job = await deps.importJobs.lockById(tenantId, jobId);
  // Solo se trabaja un job pendiente: una segunda entrega del mismo mensaje no hace nada.
  if (!job || job.status !== 'pending') return { status: 'skipped' };

  const rejectWith = async (reason: StockImportFailure): Promise<StockImportOutcome> => {
    await deps.importJobs.fail(tenantId, jobId, reason);
    return { status: 'failed', reason };
  };

  if (!ctx || !hasPermission(ctx, 'inventory.manage') || job.createdBy !== ctx.userId) {
    return rejectWith('not_allowed');
  }
  if (ctx.readOnly) return rejectWith('tenant_read_only');

  const payload = stockImportPayloadSchema.safeParse(job.payload);
  if (!payload.success || job.kind !== 'stock') return rejectWith('invalid_payload');
  const { rows } = payload.data;

  // Dos trabajos del mismo tenant no se solapan: el segundo espera, y al validar ya ve el stock
  // que dejó el primero (cada sentencia lee lo confirmado).
  await deps.lock.lockTenant(tenantId);
  const validation = await validateStockImport(ctx, rows, deps);

  // Orden global de locks entre lotes: por producto, comparación binaria como recordMovement
  // (ADR-012). La llave de idempotencia sigue siendo la fila del archivo.
  const ordered = [...validation.resolved].sort((a, b) =>
    a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0,
  );
  for (const batch of chunks(ordered, STOCK_IMPORT_LIMITS.batchSize)) {
    await recordMovement(
      ctx,
      {
        warehouseId: validation.warehouseId,
        items: batch.map((row) => ({
          type: 'initial' as const,
          productId: row.productId,
          quantity: row.quantity,
          requestId: null,
          requestLineId: null,
          note: null,
          idempotencyKey: stockMovementKey(jobId, row.row),
        })),
      },
      deps.inventory,
    );
  }

  const summary: StockImportSummary = {
    total: validation.total,
    recorded: validation.resolved.length,
    failed: validation.failedRows,
  };
  await deps.importJobs.complete(tenantId, jobId, {
    summary,
    errors: validation.errors.slice(0, STOCK_IMPORT_LIMITS.maxStoredErrors),
  });
  // Sin nombres de archivo ni contenido: solo el tipo y los totales.
  await recordAudit(
    ctx,
    {
      action: 'import_job.completed',
      entityType: 'import_job',
      entityId: jobId,
      data: { kind: 'stock', summary },
    },
    deps,
  );
  return { status: 'completed', summary };
}

/** Marca el trabajo como fallido tras un error inesperado (en una transacción nueva). */
export async function failStockImportJob(
  input: {
    readonly tenantId: string;
    readonly jobId: string;
    readonly reason: StockImportFailure;
  },
  deps: Pick<StockImportProcessDeps, 'importJobs'>,
): Promise<void> {
  const job = await deps.importJobs.lockById(input.tenantId, input.jobId);
  if (!job || job.status !== 'pending') return;
  await deps.importJobs.fail(input.tenantId, input.jobId, input.reason);
}
