// ApprovalDeliveryLog por omisión: no hay motor conectado, así que entregar falla en vez de dejar
// la entrega sin su evento. La entrega (src/app/_lib/requests.ts) conecta `engine.delivery`.
import type { ApprovalDeliveryLog } from '../application/ports';

// Guard de programación (ADR-008 §4): un Error común, no un error de dominio.
export const unavailableApprovalDeliveryLog: ApprovalDeliveryLog = {
  recordDelivered: () => {
    throw new Error('No approval engine is connected to this composition');
  },
};
