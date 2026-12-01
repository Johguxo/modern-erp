// Registrar la entrega de un SOF aprobado (E6-H3). Sin comentario: la advertencia de stock negativo
// la calcula el servidor y queda en el evento `delivered`.
import { z } from 'zod';

import { requestViewSchema, versionSchema } from './shared';

export const inputSchema = z.object({
  id: z.uuid(),
  version: versionSchema,
});
export const outputSchema = requestViewSchema.extend({
  /** Productos que quedaron con saldo negativo tras la salida. */
  negativeProductIds: z.array(z.uuid()),
});
