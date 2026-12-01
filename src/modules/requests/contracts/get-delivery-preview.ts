// Vista previa de la entrega (E6-H3): qué saldo quedaría en cada producto antes de confirmar.
import { z } from 'zod';

import { versionSchema } from './shared';

export const inputSchema = z.object({ id: z.uuid() });

export const previewItemSchema = z.object({
  productId: z.uuid(),
  productCode: z.string(),
  description: z.string(),
  unit: z.string(),
  /** Suma de las líneas activas del producto, texto con 3 decimales. */
  requested: z.string(),
  /** Saldo actual (3 decimales); null si el producto no tiene fila de saldo. */
  current: z.string().nullable(),
  /** Saldo después de entregar (3 decimales); sin fila de saldo se parte de 0. */
  after: z.string(),
  /** Queda por debajo de cero. */
  negative: z.boolean(),
});

export const outputSchema = z.object({
  /** La versión del documento con la que se calculó. */
  version: versionSchema,
  warehouseId: z.uuid(),
  items: z.array(previewItemSchema),
  negativeCount: z.number().int(),
});
