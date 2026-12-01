// Registrar la entrega de un SOF aprobado (E6-H3, flujo §6). Reglas puras: qué líneas salen del
// almacén y cómo quedarían los saldos. Cantidades con decimal.js, nunca number.
import Decimal from 'decimal.js';

import { ValidationError } from '@/shared/errors';

import type { RequestLine } from './request';
import { nextStatus, type RequestStatus } from './request-state-machine';

/** Constructor propio: no cambia la configuración global de decimal.js. */
const Dec = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

const QUANTITY_SCALE = 3;

/** InvalidTransitionError (409) si el estado no admite entregar. Devuelve el estado destino. */
export function assertCanDeliver(status: RequestStatus): RequestStatus {
  return nextStatus(status, 'deliver');
}

/** Una línea activa que sale del almacén. */
export interface DeliveryItem {
  readonly lineId: string;
  readonly productId: string;
  readonly productCode: string;
  readonly description: string;
  readonly unit: string;
  /** Texto con 3 decimales. */
  readonly quantity: string;
}

/**
 * Las líneas activas, por número de línea. Las quitadas no salen del almacén. ValidationError
 * `no_active_lines` si no queda ninguna.
 */
export function deliveryItems(lines: readonly RequestLine[]): DeliveryItem[] {
  const items = lines
    .filter((line) => line.status === 'active')
    .sort((a, b) => a.lineNo - b.lineNo)
    .map((line) => ({
      lineId: line.id,
      productId: line.productId,
      productCode: line.productCode,
      description: line.description,
      unit: line.unit,
      quantity: line.quantity,
    }));
  if (items.length === 0) {
    throw new ValidationError({
      reason: 'no_active_lines',
      fieldErrors: { lines: ['no_active_lines'] },
      message: 'Request has no active lines to deliver',
    });
  }
  return items;
}

/** Saldo de un producto en el almacén (texto con 3 decimales; puede ser negativo). */
export interface StockLevelFact {
  readonly productId: string;
  readonly quantity: string;
}

export interface DeliveryProjection {
  readonly productId: string;
  readonly productCode: string;
  readonly description: string;
  readonly unit: string;
  /** Suma de las líneas activas del producto, 3 decimales. */
  readonly requested: string;
  /** Saldo actual; null si el producto no tiene fila de saldo. */
  readonly current: string | null;
  /** Saldo después de entregar (sin fila de saldo se parte de 0), 3 decimales. */
  readonly after: string;
  /** Queda por debajo de cero (exactamente cero no cuenta). */
  readonly negative: boolean;
}

/**
 * Agrupa las líneas por producto (en el orden de la primera aparición) y proyecta el saldo que
 * quedaría. Un producto sin fila de saldo parte de 0, así que su salida lo deja negativo.
 */
export function projectDelivery(
  items: readonly DeliveryItem[],
  levels: readonly StockLevelFact[],
): DeliveryProjection[] {
  const byProduct = new Map<string, { first: DeliveryItem; requested: Decimal }>();
  for (const item of items) {
    const found = byProduct.get(item.productId);
    const quantity = new Dec(item.quantity);
    if (found) found.requested = found.requested.plus(quantity);
    else byProduct.set(item.productId, { first: item, requested: quantity });
  }
  const current = new Map(levels.map((level) => [level.productId, new Dec(level.quantity)]));

  return [...byProduct.entries()].map(([productId, { first, requested }]) => {
    const level = current.get(productId) ?? null;
    const after = (level ?? new Dec(0)).minus(requested);
    return {
      productId,
      productCode: first.productCode,
      description: first.description,
      unit: first.unit,
      requested: requested.toFixed(QUANTITY_SCALE),
      current: level === null ? null : level.toFixed(QUANTITY_SCALE),
      after: after.toFixed(QUANTITY_SCALE),
      negative: after.isNegative() && !after.isZero(),
    };
  });
}
