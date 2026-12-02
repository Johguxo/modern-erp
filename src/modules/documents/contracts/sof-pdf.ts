// Entradas del PDF del SOF (E5-H1): la ruta de descarga y el payload del job `documents.render-pdf`.
import { z } from 'zod';

export const getSofPdfInputSchema = z.object({ id: z.uuid() });

/**
 * Lo que `requests` manda a la cola al aprobar o corregir. `userId` es quien actuó: el worker arma
 * su contexto con él para leer el SOF con las mismas reglas de visibilidad que la web.
 */
export const renderPdfPayloadSchema = z.object({
  tenantId: z.uuid(),
  userId: z.uuid(),
  requestId: z.uuid(),
  version: z.number().int().min(1),
});
export type RenderPdfPayload = z.infer<typeof renderPdfPayloadSchema>;
