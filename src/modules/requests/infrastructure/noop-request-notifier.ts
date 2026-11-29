// RequestNotifier que no avisa a nadie: para lecturas y pruebas que no ejercitan los correos.
// Las escrituras de la entrega nunca deben usarlo (conectan el notifier real).
import type { RequestNotifier } from '../application/ports';

export const noopRequestNotifier: RequestNotifier = {
  notify: () => undefined,
};
