// Movimientos de stock: tipos, signo y permiso por tipo (flujo §5, ADR-002). Funciones puras.
import Decimal from 'decimal.js';

import type { Permission } from '@/shared/permissions';

export const MOVEMENT_TYPES = ['initial', 'delivery_out', 'adjustment', 'receipt'] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

/**
 * Cantidad con signo que se guarda y se suma al saldo. `quantity` llega como magnitud positiva en
 * `initial`, `receipt` y `delivery_out` (esta última resta) y con su propio signo en `adjustment`.
 */
export function signedDelta(type: MovementType, quantity: Decimal): Decimal {
  return type === 'delivery_out' ? quantity.negated() : quantity;
}

/** ¿La cantidad de entrada es válida para el tipo? (positiva, salvo ajustes: distinta de cero). */
export function isQuantityAllowed(type: MovementType, quantity: Decimal): boolean {
  if (quantity.isZero()) return false;
  return type === 'adjustment' ? true : quantity.isPositive();
}

/** La entrega descuenta con el permiso de entregar; el resto es administración de inventario. */
export function permissionFor(type: MovementType): Permission {
  return type === 'delivery_out' ? 'requests.deliver' : 'inventory.manage';
}

/** `delivery_out` exige la solicitud y la línea que lo originan. */
export function requiresRequestRefs(type: MovementType): boolean {
  return type === 'delivery_out';
}
