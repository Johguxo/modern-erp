// PdfScheduler por omisión: no hay composición de documentos conectada, así que aprobar falla en
// vez de dejar un SOF aprobado sin su PDF. La entrega (src/app/_lib/requests.ts) conecta el real.
import type { PdfScheduler } from '../application/ports';

export const unavailablePdfScheduler: PdfScheduler = {
  schedule: () => {
    throw new Error('No PDF scheduler is connected to this composition');
  },
};
