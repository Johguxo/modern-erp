// E6-H3 · Reglas puras de la entrega: transición, líneas que salen y saldos proyectados.
import { describe, expect, it } from 'vitest';

import { InvalidTransitionError, ValidationError } from '@/shared/errors';

import { assertCanDeliver, deliveryItems, projectDelivery } from './delivery';
import type { RequestLine } from './request';
import { REQUEST_STATUSES } from './request-state-machine';

const line = (
  n: number,
  productId: string,
  quantity: string,
  status: RequestLine['status'] = 'active',
): RequestLine => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  lineNo: n,
  productId,
  productCode: `P-${productId}`,
  description: `Producto ${productId}`,
  unit: 'UND',
  equipmentId: null,
  quantity,
  unitPrice: '1.0000',
  subtotal: '1.00',
  notes: null,
  status,
  revision: 1,
  needsReconfirmation: false,
});

describe('assertCanDeliver', () => {
  it('solo un SOF aprobado pasa a delivered', () => {
    expect(assertCanDeliver('approved')).toBe('delivered');
  });

  it.each(REQUEST_STATUSES.filter((status) => status !== 'approved'))(
    'desde %s lanza InvalidTransitionError',
    (status) => {
      expect(() => assertCanDeliver(status)).toThrow(InvalidTransitionError);
    },
  );
});

describe('deliveryItems', () => {
  it('toma solo las líneas activas, por número de línea', () => {
    const items = deliveryItems([
      line(3, 'c', '1.000'),
      line(2, 'b', '2.000', 'removed'),
      line(1, 'a', '3.000'),
    ]);
    expect(items.map((item) => [item.productId, item.quantity])).toEqual([
      ['a', '3.000'],
      ['c', '1.000'],
    ]);
    expect(items[0]).toMatchObject({ lineId: line(1, 'a', '3.000').id, unit: 'UND' });
  });

  it('sin líneas activas lanza no_active_lines', () => {
    expect(() => deliveryItems([line(1, 'a', '1.000', 'removed')])).toThrow(ValidationError);
    expect(() => deliveryItems([])).toThrow(
      expect.objectContaining({ reason: 'no_active_lines' }) as unknown,
    );
  });
});

describe('projectDelivery', () => {
  const items = deliveryItems([
    line(1, 'a', '4.000'),
    line(2, 'b', '2.500'),
    line(3, 'a', '1.000'),
  ]);

  it('agrupa por producto y resta del saldo', () => {
    const result = projectDelivery(items, [
      { productId: 'a', quantity: '10.000' },
      { productId: 'b', quantity: '2.500' },
    ]);
    expect(result).toEqual([
      expect.objectContaining({
        productId: 'a',
        requested: '5.000',
        current: '10.000',
        after: '5.000',
        negative: false,
      }),
      // Quedar exactamente en 0 no cuenta como negativo.
      expect.objectContaining({
        productId: 'b',
        requested: '2.500',
        current: '2.500',
        after: '0.000',
        negative: false,
      }),
    ]);
  });

  it('marca negativo lo que queda por debajo de cero, con saldo negativo previo incluido', () => {
    const result = projectDelivery(items, [
      { productId: 'a', quantity: '4.999' },
      { productId: 'b', quantity: '-1.000' },
    ]);
    expect(result[0]).toMatchObject({ after: '-0.001', negative: true });
    expect(result[1]).toMatchObject({ current: '-1.000', after: '-3.500', negative: true });
  });

  it('un producto sin fila de saldo parte de 0: current null y queda negativo', () => {
    const result = projectDelivery(items, []);
    expect(result[0]).toMatchObject({ current: null, after: '-5.000', negative: true });
    expect(result[1]).toMatchObject({ current: null, after: '-2.500', negative: true });
  });
});
