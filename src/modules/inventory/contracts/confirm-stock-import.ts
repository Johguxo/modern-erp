// Confirmar la importación del stock inicial (E6-H2): el servidor lee el archivo (el cliente nunca
// manda filas), guarda las filas sin validar en el trabajo y lo encola para el worker.
import { z } from 'zod';

import { importRowsInputSchema } from './import-stock';

export const inputSchema = z.object({ rows: importRowsInputSchema });

export const outputSchema = z.object({
  jobId: z.uuid(),
  /** false si no se pudo encolar: el trabajo queda pendiente y se muestra como "no se pudo iniciar". */
  queued: z.boolean(),
});
