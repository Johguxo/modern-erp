import { describe, expect, it } from 'vitest';

import { ForbiddenError, InvalidTransitionError, ValidationError } from '@/shared/errors';

import {
  balanceText,
  deliveredByViewer,
  isNoPreviewError,
  negativeItems,
  shouldReload,
  type DeliveryPreviewView,
} from './deliver-preview';

const item = (
  productId: string,
  overrides: Partial<DeliveryPreviewView['items'][number]> = {},
): DeliveryPreviewView['items'][number] => ({
  productId,
  productCode: `GEN-${productId}`,
  description: 'Producto',
  unit: 'UND',
  requested: '3.000',
  current: '5.000',
  after: '2.000',
  negative: false,
  ...overrides,
});

describe('negativeItems', () => {
  it('solo devuelve los productos que quedarían negativos, en orden', () => {
    const preview = {
      items: [
        item('a'),
        item('b', { negative: true, after: '-1.000' }),
        item('c', { negative: true, current: null, after: '-2.000' }),
      ],
    };
    expect(negativeItems(preview).map((i) => i.productId)).toEqual(['b', 'c']);
  });

  it('sin vista previa, no hay productos', () => {
    expect(negativeItems(null)).toEqual([]);
  });
});

describe('balanceText', () => {
  it('«actual → después»', () => {
    expect(balanceText({ current: '1.000', after: '-2.000' })).toBe('1 → -2');
  });

  it('sin fila de saldo, el actual es «—»', () => {
    expect(balanceText({ current: null, after: '-2.000' })).toBe('— → -2');
  });
});

describe('shouldReload', () => {
  it('conflicto y transición inválida piden recargar; lo demás no', () => {
    expect(shouldReload({ code: 'CONFLICT' })).toBe(true);
    expect(shouldReload({ code: 'INVALID_TRANSITION' })).toBe(true);
    expect(shouldReload({ code: 'FORBIDDEN' })).toBe(false);
    expect(shouldReload({ code: 'VALIDATION' })).toBe(false);
  });
});

describe('isNoPreviewError', () => {
  it('sin líneas activas o transición inválida: sigue sin vista previa', () => {
    expect(isNoPreviewError(new ValidationError({ reason: 'no_active_lines' }))).toBe(true);
    expect(isNoPreviewError(new InvalidTransitionError({ from: 'draft', event: 'deliver' }))).toBe(
      true,
    );
  });

  it('cualquier otro error se propaga', () => {
    expect(isNoPreviewError(new ValidationError({ reason: 'other' }))).toBe(false);
    expect(isNoPreviewError(new ForbiddenError())).toBe(false);
    expect(isNoPreviewError(new Error('boom'))).toBe(false);
  });
});

describe('deliveredByViewer', () => {
  const ME = 'user-1';
  const delivered = (actorId: string | null) => ({ kind: 'delivery', state: 'done', actorId });

  it('es verdadero solo si el evento de entrega hecho es de quien mira', () => {
    expect(deliveredByViewer([delivered(ME)], ME)).toBe(true);
    expect(deliveredByViewer([delivered('user-2')], ME)).toBe(false);
    expect(deliveredByViewer([delivered(null)], ME)).toBe(false);
  });

  it('sin evento de entrega hecho no hay aviso', () => {
    expect(deliveredByViewer([], ME)).toBe(false);
    expect(deliveredByViewer([{ kind: 'delivery', state: 'upcoming', actorId: ME }], ME)).toBe(
      false,
    );
    expect(deliveredByViewer([{ kind: 'approved', state: 'done', actorId: ME }], ME)).toBe(false);
  });
});
