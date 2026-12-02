// Cantidades de stock (CLAUDE.md regla 5): decimal.js en el dominio, numeric(14,3) en la base y
// string en los contratos. Nunca number.
import Decimal from 'decimal.js';

export const QUANTITY_SCALE = 3;
/** Hasta 11 enteros y 3 decimales (numeric(14,3)), sin signo ni notación científica. */
export const QUANTITY_PATTERN = /^\d{1,11}(\.\d{1,3})?$/;
/** Igual, con signo opcional (ajustes). */
export const SIGNED_QUANTITY_PATTERN = /^-?\d{1,11}(\.\d{1,3})?$/;

export function isValidQuantity(raw: string): boolean {
  return QUANTITY_PATTERN.test(raw);
}

export function isValidSignedQuantity(raw: string): boolean {
  return SIGNED_QUANTITY_PATTERN.test(raw);
}

/** Texto de la base o del contrato → Decimal. Lanza si no es un decimal bien formado. */
export function parseQuantity(raw: string): Decimal {
  const text = raw.trim();
  if (!isValidSignedQuantity(text)) throw new RangeError('Invalid quantity');
  return new Decimal(text);
}

/** Decimal → texto canónico con 3 decimales ("14" → "14.000"). */
export function formatQuantity(value: Decimal): string {
  return value.toFixed(QUANTITY_SCALE);
}

/** Texto → texto canónico con 3 decimales. */
export function normalizeQuantity(raw: string): string {
  return formatQuantity(parseQuantity(raw));
}
