// Registrar un lote de movimientos de stock. No tiene acción de UI: lo llaman otros casos de uso
// (stock inicial, entrega) dentro de su propia transacción.
import { z } from 'zod';

import { MOVEMENT_TYPES, isQuantityAllowed, requiresRequestRefs } from '../domain/movement';
import { SIGNED_QUANTITY_PATTERN, isValidSignedQuantity, parseQuantity } from '../domain/quantity';

export const MAX_ITEMS = 500;
export const NOTE_MAX = 500;
export const KEY_MAX = 120;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value));

const itemSchema = z
  .object({
    type: z.enum(MOVEMENT_TYPES),
    productId: z.uuid(),
    /** Magnitud positiva (initial, receipt, delivery_out) o con signo (adjustment). Texto, nunca number. */
    quantity: z.string().trim().regex(SIGNED_QUANTITY_PATTERN),
    requestId: z.uuid().nullish().default(null),
    requestLineId: z.uuid().nullish().default(null),
    note: optionalText(NOTE_MAX),
    idempotencyKey: optionalText(KEY_MAX),
  })
  .superRefine((item, ctx) => {
    if (isValidSignedQuantity(item.quantity)) {
      if (!isQuantityAllowed(item.type, parseQuantity(item.quantity))) {
        ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'Invalid quantity for type' });
      }
    }
    if (requiresRequestRefs(item.type)) {
      if (!item.requestId) {
        ctx.addIssue({ code: 'custom', path: ['requestId'], message: 'requestId required' });
      }
      if (!item.requestLineId) {
        ctx.addIssue({
          code: 'custom',
          path: ['requestLineId'],
          message: 'requestLineId required',
        });
      }
    }
  });

export const inputSchema = z.object({
  /** Almacén del documento; sin él, el almacén por defecto del tenant. */
  warehouseId: z.uuid().nullish(),
  items: z.array(itemSchema).min(1).max(MAX_ITEMS),
});

export const outputSchema = z.object({
  warehouseId: z.uuid(),
  /** En el mismo orden que la entrada. */
  movements: z.array(
    z.object({
      id: z.uuid(),
      productId: z.uuid(),
      type: z.enum(MOVEMENT_TYPES),
      /** Con signo, 3 decimales. */
      quantity: z.string(),
      /** Saldo del producto tras el movimiento, 3 decimales. */
      balance: z.string(),
      /** La llave ya estaba registrada con los mismos datos: no se tocó el saldo. */
      replayed: z.boolean(),
    }),
  ),
  /** Saldo final de cada producto del lote (por productId), 3 decimales. */
  balances: z.record(z.uuid(), z.string()),
  /** Productos que quedaron con saldo negativo (la entrega guarda la advertencia). */
  negativeProductIds: z.array(z.uuid()),
});
