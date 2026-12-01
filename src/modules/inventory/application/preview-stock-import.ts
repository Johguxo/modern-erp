// Vista previa de la importación del stock inicial (E6-H2, inventory.manage): valida todas las
// filas ya extraídas del archivo y devuelve totales, las primeras filas y los errores. No guarda
// nada.
import type { z } from 'zod';

import { requirePermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';

import type { inputSchema, outputSchema } from '../contracts/preview-stock-import';
import { STOCK_IMPORT_LIMITS } from '../domain/initial-stock';

import type { StockImportValidationDeps } from './import-ports';
import { validateStockImport } from './validate-stock-import';

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

export async function previewStockImport(
  ctx: Ctx,
  input: Input,
  deps: StockImportValidationDeps,
): Promise<Output> {
  requirePermission(ctx, 'inventory.manage');
  const validation = await validateStockImport(ctx, input.rows, deps);
  return {
    total: validation.total,
    valid: validation.resolved.length,
    failed: validation.failedRows,
    errorsTotal: validation.errors.length,
    rows: input.rows.slice(0, STOCK_IMPORT_LIMITS.previewRows),
    errors: validation.errors.slice(0, STOCK_IMPORT_LIMITS.maxStoredErrors),
  };
}
