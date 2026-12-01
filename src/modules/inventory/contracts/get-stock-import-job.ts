// Estado y resultado de un trabajo de importación de stock (E6-H2).
import { z } from 'zod';

import { importStatusSchema, rowErrorSchema, stockImportSummarySchema } from './import-stock';

export const inputSchema = z.object({ id: z.uuid() });

export const outputSchema = z.object({
  id: z.uuid(),
  status: importStatusSchema,
  /** Pendiente por más de 5 minutos: nadie lo tomó (se calcula al leer, no se guarda). */
  stalled: z.boolean(),
  /** Presente cuando el trabajo terminó bien. */
  summary: stockImportSummarySchema.nullable(),
  /** Presente cuando falló: not_allowed, tenant_read_only, invalid_payload o unexpected. */
  failureReason: z.string().nullable(),
  /** Hasta 500 filas con error. */
  errors: z.array(rowErrorSchema),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
