// Validación completa de un archivo de stock inicial (E6-H2), compartida por la vista previa, la
// creación del trabajo y el job. Orden: chequeo de filas → almacén por defecto → productos por
// código → productos con movimientos → resolución. Solo lee.
import type { ImportRow } from '@/modules/catalog';
import type { Ctx } from '@/shared/context';

import {
  checkStockRows,
  resolveStockRows,
  type ResolvedStockRow,
  type StockRowError,
} from '../domain/initial-stock';

import type { StockImportValidationDeps } from './import-ports';

export interface StockImportValidation {
  readonly warehouseId: string;
  /** Filas de datos del archivo. */
  readonly total: number;
  /** Filas listas para registrar, en el orden del archivo. */
  readonly resolved: ResolvedStockRow[];
  /** Todos los errores, en orden de fila. */
  readonly errors: StockRowError[];
  /** Filas con al menos un error. */
  readonly failedRows: number;
}

export async function validateStockImport(
  ctx: Ctx,
  rows: readonly ImportRow[],
  deps: StockImportValidationDeps,
): Promise<StockImportValidation> {
  const checked = checkStockRows(rows);
  const warehouseId = await deps.catalog.defaultWarehouseId(ctx);

  const codes = [...new Set(checked.valid.map((row) => row.code))];
  const products = codes.length === 0 ? [] : await deps.catalog.findProductsByCodes(ctx, codes);
  const productIdsByCode = new Map(products.map((product) => [product.code, product.id]));

  const productIds = [...new Set(productIdsByCode.values())];
  const withMovements =
    productIds.length === 0
      ? new Set<string>()
      : await deps.history.productsWithMovements(ctx.tenantId, warehouseId, productIds);

  const resolved = resolveStockRows(checked.valid, productIdsByCode, withMovements);
  // Array.prototype.sort es estable: los errores de una misma fila conservan su orden.
  const errors = [...checked.errors, ...resolved.errors].sort((a, b) => a.row - b.row);
  return {
    warehouseId,
    total: rows.length,
    resolved: resolved.valid,
    errors,
    failedRows: checked.failedRows + resolved.failedRows,
  };
}
