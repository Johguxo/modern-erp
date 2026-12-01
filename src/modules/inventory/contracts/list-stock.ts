// Tabla de stock actual (E6-H2): una página de productos del catálogo con su saldo en el almacén por
// defecto. Cantidades como texto con 3 decimales; `stock` es null si el producto no tiene saldo.
import { z } from 'zod';

import { paginationSchema } from '@/shared/pagination';

export const SEARCH_MAX = 100;

export const inputSchema = paginationSchema.extend({
  /** Texto en código o nombre; ausente, vacío o solo espacios → null. */
  q: z.preprocess(
    (value) =>
      value === undefined || (typeof value === 'string' && value.trim() === '') ? null : value,
    z.string().trim().max(SEARCH_MAX).nullable(),
  ),
});

export const stockRowSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  unit: z.string(),
  active: z.boolean(),
  /** numeric(14,3) en texto (puede ser negativo); null si no hay fila de saldo (desconocido, no cero). */
  stock: z.string().nullable(),
});

export const outputSchema = z.object({
  items: z.array(stockRowSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
});
