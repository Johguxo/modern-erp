import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';

import { isQuantityAllowed, permissionFor, requiresRequestRefs, signedDelta } from './movement';

describe('movement', () => {
  it('delivery_out resta; el resto suma tal cual', () => {
    expect(signedDelta('delivery_out', new Decimal('3')).toFixed(3)).toBe('-3.000');
    expect(signedDelta('initial', new Decimal('3')).toFixed(3)).toBe('3.000');
    expect(signedDelta('receipt', new Decimal('3')).toFixed(3)).toBe('3.000');
    expect(signedDelta('adjustment', new Decimal('-3')).toFixed(3)).toBe('-3.000');
    expect(signedDelta('adjustment', new Decimal('3')).toFixed(3)).toBe('3.000');
  });

  it('la cantidad válida depende del tipo', () => {
    expect(isQuantityAllowed('initial', new Decimal('1'))).toBe(true);
    expect(isQuantityAllowed('initial', new Decimal('-1'))).toBe(false);
    expect(isQuantityAllowed('delivery_out', new Decimal('-1'))).toBe(false);
    expect(isQuantityAllowed('adjustment', new Decimal('-1'))).toBe(true);
    for (const type of ['initial', 'delivery_out', 'adjustment', 'receipt'] as const) {
      expect(isQuantityAllowed(type, new Decimal('0'))).toBe(false);
    }
  });

  it('el permiso depende del tipo', () => {
    expect(permissionFor('delivery_out')).toBe('requests.deliver');
    expect(permissionFor('initial')).toBe('inventory.manage');
    expect(permissionFor('adjustment')).toBe('inventory.manage');
    expect(permissionFor('receipt')).toBe('inventory.manage');
  });

  it('solo delivery_out exige solicitud y línea', () => {
    expect(requiresRequestRefs('delivery_out')).toBe(true);
    expect(requiresRequestRefs('initial')).toBe(false);
  });
});
