// PdfScheduler por omisión: no hay composición de documentos conectada, así que aprobar falla en
// vez de dejar un SOF aprobado sin su PDF. La entrega (src/app/_lib/requests.ts) conecta el real.
import type { PdfScheduler } from '../application/ports';

// Es un guard de programación (ADR-008 §4), no un error de dominio: una composición sin scheduler
// es un bug de cableado y debe fallar de forma ruidosa, por eso lanza un Error común.
export const unavailablePdfScheduler: PdfScheduler = {
  schedule: () => {
    throw new Error('No PDF scheduler is connected to this composition');
  },
};
