// Stock inicial desde Excel (E6-H2): columnas del archivo, validación fila por fila y resolución
// contra el catálogo y el libro. Puro: sin base de datos ni librerías de Excel; recibe las filas
// ya extraídas como texto (`ImportRow`, de catalog) y devuelve filas válidas y errores con una
// clave `reason` que traduce la UI.
import type { ColumnSpec, ImportRow } from '@/modules/catalog';

import { QUANTITY_PATTERN, formatQuantity, parseQuantity } from './quantity';

/** Columnas del archivo: Código y Cantidad (el almacén es el por defecto y no lleva nota). */
export const STOCK_COLUMNS: readonly ColumnSpec[] = [
  { key: 'code', required: true, header: 'Código', aliases: ['codigo', 'code'] },
  {
    key: 'quantity',
    required: true,
    header: 'Cantidad',
    aliases: ['cantidad', 'quantity', 'stock', 'stock inicial'],
  },
];

export const STOCK_IMPORT_LIMITS = {
  /** Filas por archivo (igual que el catálogo). */
  maxRows: 5000,
  /** Filas que muestra la vista previa. */
  previewRows: 20,
  /** Errores que se guardan en el trabajo (el resumen cuenta todos). */
  maxStoredErrors: 500,
  /** Tamaño del payload JSON del trabajo. */
  maxPayloadBytes: 5 * 1024 * 1024,
  /** Movimientos por llamada a recordMovement (su máximo). */
  batchSize: 500,
} as const;

/** Claves de los mensajes (messages.stock.importer.rowReasons). */
export const STOCK_ROW_REASONS = {
  required: 'required',
  invalidQuantity: 'invalid_quantity',
  quantityComma: 'quantity_comma',
  quantityNotPositive: 'quantity_not_positive',
  duplicateInFile: 'duplicate_in_file',
  productNotFound: 'product_not_found',
  alreadyHasStock: 'already_has_stock',
} as const;

export type StockRowReason = (typeof STOCK_ROW_REASONS)[keyof typeof STOCK_ROW_REASONS];

export type StockField = 'code' | 'quantity';

export interface StockRowError {
  /** Número de fila de la hoja (el encabezado es la 1). */
  readonly row: number;
  /** Código leído de esa fila, si lo hay. */
  readonly code: string | null;
  readonly field: StockField | null;
  readonly reason: StockRowReason;
  readonly params: Readonly<Record<string, string | number>>;
}

export interface CheckedStockRow {
  readonly row: number;
  /** Normalizado: recortado y en mayúsculas. */
  readonly code: string;
  /** numeric(14,3) en texto, siempre mayor que 0. */
  readonly quantity: string;
}

export interface ResolvedStockRow extends CheckedStockRow {
  readonly productId: string;
}

export interface StockRowsCheck<R> {
  readonly valid: R[];
  /** Todos los errores, en orden de fila. */
  readonly errors: StockRowError[];
  /** Filas con al menos un error. */
  readonly failedRows: number;
}

/** Igual que el catálogo: recortado y en mayúsculas. */
export function normalizeStockCode(raw: string): string {
  return raw.trim().toUpperCase();
}

const CODE_DISPLAY_MAX = 40;

type QuantityCheck =
  | { readonly ok: true; readonly quantity: string }
  | { readonly ok: false; readonly reason: StockRowReason };

function checkQuantity(raw: string | null): QuantityCheck {
  const text = raw?.trim() ?? '';
  if (text === '') return { ok: false, reason: STOCK_ROW_REASONS.required };
  // «1,5»: casi siempre es un decimal escrito a la latina; se pide el punto, no se adivina.
  if (text.includes(',')) return { ok: false, reason: STOCK_ROW_REASONS.quantityComma };
  if (!QUANTITY_PATTERN.test(text)) return { ok: false, reason: STOCK_ROW_REASONS.invalidQuantity };
  const value = parseQuantity(text);
  if (!value.greaterThan(0)) return { ok: false, reason: STOCK_ROW_REASONS.quantityNotPositive };
  return { ok: true, quantity: formatQuantity(value) };
}

/**
 * Revisa cada fila del archivo: código obligatorio y cantidad mayor que 0 (punto decimal, hasta 3
 * decimales, sin signo, coma ni exponente). Un código repetido en el archivo marca TODAS sus
 * filas (`duplicate_in_file`, con las filas en `params.rows`): no hay forma de corregir un stock
 * inicial después, así que no se adivina cuál valía.
 */
export function checkStockRows(rows: readonly ImportRow[]): StockRowsCheck<CheckedStockRow> {
  const codeOf = (row: ImportRow): string => normalizeStockCode(row.values.code ?? '');

  const rowsByCode = new Map<string, number[]>();
  for (const row of rows) {
    const code = codeOf(row);
    if (code === '') continue;
    const list = rowsByCode.get(code);
    if (list) list.push(row.row);
    else rowsByCode.set(code, [row.row]);
  }

  const valid: CheckedStockRow[] = [];
  const errors: StockRowError[] = [];
  const failed = new Set<number>();

  for (const row of rows) {
    const code = codeOf(row);
    const shownCode = code === '' ? null : code.slice(0, CODE_DISPLAY_MAX);
    const rowErrors: StockRowError[] = [];

    if (code === '') {
      rowErrors.push({
        row: row.row,
        code: null,
        field: 'code',
        reason: STOCK_ROW_REASONS.required,
        params: {},
      });
    } else {
      const same = rowsByCode.get(code) ?? [];
      if (same.length > 1) {
        rowErrors.push({
          row: row.row,
          code: shownCode,
          field: 'code',
          reason: STOCK_ROW_REASONS.duplicateInFile,
          params: { rows: same.join(', ') },
        });
      }
    }

    const quantity = checkQuantity(row.values.quantity ?? null);
    if (!quantity.ok) {
      rowErrors.push({
        row: row.row,
        code: shownCode,
        field: 'quantity',
        reason: quantity.reason,
        params: {},
      });
    }

    if (rowErrors.length > 0) {
      failed.add(row.row);
      errors.push(...rowErrors);
    } else if (quantity.ok) {
      valid.push({ row: row.row, code, quantity: quantity.quantity });
    }
  }

  return { valid, errors, failedRows: failed.size };
}

/**
 * Cruza las filas válidas con el catálogo (`productIdsByCode`, por código normalizado) y con el
 * libro (`productsWithMovements`: cualquier fila en stock_movements del almacén, aunque sume 0).
 * Un producto inactivo se acepta, igual que en recordMovement.
 */
export function resolveStockRows(
  rows: readonly CheckedStockRow[],
  productIdsByCode: ReadonlyMap<string, string>,
  productsWithMovements: ReadonlySet<string>,
): StockRowsCheck<ResolvedStockRow> {
  const valid: ResolvedStockRow[] = [];
  const errors: StockRowError[] = [];
  for (const row of rows) {
    const productId = productIdsByCode.get(row.code);
    const base = { row: row.row, code: row.code, field: 'code', params: {} } as const;
    if (productId === undefined) {
      errors.push({ ...base, reason: STOCK_ROW_REASONS.productNotFound });
    } else if (productsWithMovements.has(productId)) {
      errors.push({ ...base, reason: STOCK_ROW_REASONS.alreadyHasStock });
    } else {
      valid.push({ ...row, productId });
    }
  }
  return { valid, errors, failedRows: errors.length };
}

/** Llave de idempotencia del movimiento de una fila: reentregar el job no duplica el saldo. */
export function stockMovementKey(jobId: string, row: number): string {
  return `import:${jobId}:${row}`;
}
