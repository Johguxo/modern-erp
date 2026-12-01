// Saldo de un almacén (el del documento o, sin él, el por defecto) para un grupo de productos.
import { z } from 'zod';

export const MAX_PRODUCTS = 50;

export const inputSchema = z.object({
  /** Almacén del documento (debe ser del tenant); sin él, el almacén por defecto. */
  warehouseId: z.uuid().nullish(),
  productIds: z.array(z.uuid()).max(MAX_PRODUCTS),
});

export const outputSchema = z.object({
  warehouseId: z.uuid(),
  /** Solo los productos con saldo registrado; los demás no aparecen (sin datos, no es cero). */
  levels: z.array(z.object({ productId: z.uuid(), quantity: z.string() })),
});
