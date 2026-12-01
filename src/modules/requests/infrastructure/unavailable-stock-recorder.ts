// StockRecorder por omisión: no hay inventario conectado, así que entregar falla en vez de dejar un
// SOF entregado sin su salida de almacén. La entrega (src/app/_lib/requests.ts) conecta el real.
import type { StockRecorder } from '../application/ports';

// Es un guard de programación (ADR-008 §4), no un error de dominio: una composición sin inventario
// es un bug de cableado y debe fallar de forma ruidosa, por eso lanza un Error común.
const unavailable = () => {
  throw new Error('No stock recorder is connected to this composition');
};

export const unavailableStockRecorder: StockRecorder = {
  levels: unavailable,
  deliver: unavailable,
};
