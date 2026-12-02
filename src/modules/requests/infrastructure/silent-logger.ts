// Logger por omisión de requests: no escribe nada. La entrega pasa el logger real
// (src/app/_lib/requests.ts); sin él, avisos como una entrega repetida simplemente no se registran.
import type { Logger } from '@/shared/ports/logger';

export const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silentLogger,
};
