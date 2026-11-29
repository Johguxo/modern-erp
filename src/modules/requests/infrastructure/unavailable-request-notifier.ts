// RequestNotifier por omisión: no hay composición de avisos conectada, así que enviar, decidir o
// corregir falla en vez de dejar a los aprobadores sin correo. La entrega
// (src/app/_lib/requests.ts) conecta el real.
import type { RequestNotifier } from '../application/ports';

// Es un guard de programación (ADR-008 §4), no un error de dominio: una composición sin notifier
// es un bug de cableado y debe fallar de forma ruidosa, por eso lanza un Error común.
export const unavailableRequestNotifier: RequestNotifier = {
  notify: () => {
    throw new Error('No request notifier is connected to this composition');
  },
};
