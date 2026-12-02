import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';

import { DEFAULT_NEGATIVE_STOCK_POLICY, negativeProductIds } from './balance';

describe('balance', () => {
  it('la política por defecto permite saldos negativos', () => {
    expect(DEFAULT_NEGATIVE_STOCK_POLICY).toBe('allow');
  });

  it('marca solo los productos con saldo menor que cero', () => {
    expect(
      negativeProductIds([
        { productId: 'a', quantity: new Decimal('-0.001') },
        { productId: 'b', quantity: new Decimal('0') },
        { productId: 'c', quantity: new Decimal('5') },
      ]),
    ).toEqual(['a']);
  });
});
