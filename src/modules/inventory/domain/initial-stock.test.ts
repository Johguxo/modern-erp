import { describe, expect, it } from 'vitest';

import type { ImportRow } from '@/modules/catalog';

import {
  STOCK_COLUMNS,
  checkStockRows,
  resolveStockRows,
  stockMovementKey,
  type CheckedStockRow,
} from './initial-stock';

const row = (n: number, code: string | null, quantity: string | null): ImportRow => ({
  row: n,
  values: { code, quantity },
});

describe('STOCK_COLUMNS', () => {
  it('pide Código y Cantidad', () => {
    expect(STOCK_COLUMNS.map((c) => [c.key, c.required])).toEqual([
      ['code', true],
      ['quantity', true],
    ]);
  });
});

describe('checkStockRows', () => {
  it('normaliza el código y la cantidad', () => {
    const { valid, errors } = checkStockRows([row(2, ' ab-1 ', '14'), row(3, 'x', '0.5')]);
    expect(errors).toEqual([]);
    expect(valid).toEqual([
      { row: 2, code: 'AB-1', quantity: '14.000' },
      { row: 3, code: 'X', quantity: '0.500' },
    ]);
  });

  it('acepta hasta 3 decimales y 11 enteros', () => {
    const { valid } = checkStockRows([row(2, 'A', '99999999999.999'), row(3, 'B', '1.25')]);
    expect(valid.map((v) => v.quantity)).toEqual(['99999999999.999', '1.250']);
  });

  it.each([
    ['', 'required'],
    [null, 'required'],
    ['0', 'quantity_not_positive'],
    ['0.000', 'quantity_not_positive'],
    ['-1', 'invalid_quantity'],
    ['+1', 'invalid_quantity'],
    ['1e3', 'invalid_quantity'],
    ['1.0001', 'invalid_quantity'],
    ['abc', 'invalid_quantity'],
    ['100000000000', 'invalid_quantity'],
    ['1,5', 'quantity_comma'],
    ['1.234,5', 'quantity_comma'],
  ])('cantidad %j → %s', (quantity, reason) => {
    const { valid, errors, failedRows } = checkStockRows([row(2, 'A', quantity)]);
    expect(valid).toEqual([]);
    expect(errors).toEqual([{ row: 2, code: 'A', field: 'quantity', reason, params: {} }]);
    expect(failedRows).toBe(1);
  });

  it('código vacío → required', () => {
    const { errors } = checkStockRows([row(2, '  ', '1'), row(3, null, '1')]);
    expect(errors.map((e) => [e.row, e.field, e.reason])).toEqual([
      [2, 'code', 'required'],
      [3, 'code', 'required'],
    ]);
  });

  it('marca el código repetido en TODAS sus filas (sin importar mayúsculas) y no importa ninguna', () => {
    const { valid, errors, failedRows } = checkStockRows([
      row(2, 'dup', '1'),
      row(3, 'OK', '2'),
      row(4, 'DUP', '3'),
      row(5, ' dup ', '4'),
    ]);
    expect(valid).toEqual([{ row: 3, code: 'OK', quantity: '2.000' }]);
    expect(errors).toHaveLength(3);
    expect(errors.every((e) => e.reason === 'duplicate_in_file' && e.field === 'code')).toBe(true);
    expect(errors.map((e) => e.row)).toEqual([2, 4, 5]);
    expect(errors[0]?.params).toEqual({ rows: '2, 4, 5' });
    expect(failedRows).toBe(3);
  });

  it('una fila con varios problemas cuenta una sola vez en failedRows', () => {
    const { errors, failedRows } = checkStockRows([row(2, 'D', 'x'), row(3, 'D', '1')]);
    expect(errors.map((e) => [e.row, e.field])).toEqual([
      [2, 'code'],
      [2, 'quantity'],
      [3, 'code'],
    ]);
    expect(failedRows).toBe(2);
  });
});

describe('resolveStockRows', () => {
  const rows: CheckedStockRow[] = [
    { row: 2, code: 'A', quantity: '1.000' },
    { row: 3, code: 'GHOST', quantity: '2.000' },
    { row: 4, code: 'B', quantity: '3.000' },
  ];
  const ids = new Map([
    ['A', 'pa'],
    ['B', 'pb'],
  ]);

  it('marca product_not_found y already_has_stock', () => {
    const { valid, errors, failedRows } = resolveStockRows(rows, ids, new Set(['pb']));
    expect(valid).toEqual([{ row: 2, code: 'A', quantity: '1.000', productId: 'pa' }]);
    expect(errors).toEqual([
      { row: 3, code: 'GHOST', field: 'code', reason: 'product_not_found', params: {} },
      { row: 4, code: 'B', field: 'code', reason: 'already_has_stock', params: {} },
    ]);
    expect(failedRows).toBe(2);
  });

  it('sin problemas deja todas las filas', () => {
    const result = resolveStockRows([rows[0] as CheckedStockRow], ids, new Set());
    expect(result.valid).toHaveLength(1);
    expect(result.errors).toEqual([]);
  });
});

describe('stockMovementKey', () => {
  it('es import:<job>:<fila>', () => {
    expect(stockMovementKey('job-1', 7)).toBe('import:job-1:7');
  });
});
