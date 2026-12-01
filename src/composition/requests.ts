// Composición de requests con approvals (E3-H1, E4-H2, ADR-008), compartida entre la web, el worker
// y la composición de documents. requests define los puertos y el motor de approvals los implementa
// por estructura (sin importarse entre sí); aquí se unen. Recibe clock y logger en vez de usar los
// globales: así la misma composición sirve a los tres procesos. Sin PdfScheduler: lo conecta la
// escritura de la web (src/app/_lib/requests.ts).
//
// También une requests con inventory (E6-H3): la entrega saca el stock con `recordMovement` y lee
// saldos con `getStockLevels`. requests define el puerto StockRecorder; inventory y requests no se
// importan entre sí.
import type { DbExecutor } from '@/db';
import { createApprovalEngine } from '@/modules/approvals';
import {
  createInventoryDeps,
  getStockLevels,
  recordMovement,
  recordMovementContract,
} from '@/modules/inventory';
import type { RequestsExtras, StockRecorder } from '@/modules/requests';
import { UNKNOWN_CLIENT, type ClientInfo } from '@/shared/ports/client-info';
import type { Ctx } from '@/shared/context';
import type { Clock } from '@/shared/ports/clock';
import type { Logger } from '@/shared/ports/logger';

/** Productos por consulta de saldos: el máximo de `getStockLevels`. */
const LEVELS_BATCH = 50;

/**
 * El StockRecorder de la entrega sobre la transacción `tx`. `deliver` llama UNA sola vez a
 * `recordMovement` con todo el lote: así los locks de saldo salen ordenados por producto y dos
 * entregas cruzadas no se bloquean en cruz.
 */
export function createStockRecorder(
  tx: DbExecutor,
  extras: { readonly client: ClientInfo },
): StockRecorder {
  const deps = createInventoryDeps(tx, extras);
  const levels = batchedLevels(async (ctx, input) => {
    const result = await getStockLevels(ctx, input, deps);
    return result.levels;
  });
  return {
    levels,
    async deliver(ctx, input) {
      const parsed = recordMovementContract.inputSchema.safeParse({
        warehouseId: input.warehouseId,
        items: input.lines.map((line) => ({
          type: 'delivery_out',
          productId: line.productId,
          quantity: line.quantity,
          requestId: input.requestId,
          requestLineId: line.lineId,
          note: input.requestNumber,
          idempotencyKey: `deliver:${line.lineId}`,
        })),
      });
      if (!parsed.success) {
        throw new Error(
          `El lote de la entrega ${input.requestNumber} no cumple el contrato de recordMovement: ${parsed.error.message}`,
          { cause: parsed.error },
        );
      }
      const result = await recordMovement(ctx, parsed.data, deps);
      // El saldo final de cada producto negativo es el balance de su último movimiento del lote
      // (un producto con varias líneas tiene varios): sin releer, con los locks aún tomados.
      const lastBalance = new Map<string, string>();
      for (const movement of result.movements)
        lastBalance.set(movement.productId, movement.balance);
      const negativeProductIds = result.negativeProductIds;
      return {
        negativeProductIds,
        negativeBalances: Object.fromEntries(
          negativeProductIds.flatMap((productId) => {
            const balance = lastBalance.get(productId);
            return balance === undefined ? [] : [[productId, balance]];
          }),
        ),
        replayed: result.movements.some((movement) => movement.replayed),
      };
    },
  };
}

/**
 * Parte la consulta de saldos en lotes de `LEVELS_BATCH` productos distintos (el máximo de
 * `getStockLevels`) y junta las respuestas.
 */
export function batchedLevels(
  fetchBatch: (
    ctx: Ctx,
    input: { warehouseId: string; productIds: string[] },
  ) => Promise<readonly { productId: string; quantity: string }[]>,
): StockRecorder['levels'] {
  return async (ctx, input) => {
    const productIds = [...new Set(input.productIds)];
    const found: { productId: string; quantity: string }[] = [];
    for (let i = 0; i < productIds.length; i += LEVELS_BATCH) {
      found.push(
        ...(await fetchBatch(ctx, {
          warehouseId: input.warehouseId,
          productIds: productIds.slice(i, i + LEVELS_BATCH),
        })),
      );
    }
    return found;
  };
}

/** Las piezas de requests que implementa inventory, sobre la transacción `tx`. */
export function inventoryExtras(
  tx: DbExecutor,
  extras: { readonly client: ClientInfo },
): Required<Pick<RequestsExtras, 'stock'>> {
  return { stock: createStockRecorder(tx, extras) };
}

export type ApprovalsExtras = Omit<RequestsExtras, 'client' | 'pdf' | 'stock'> &
  Required<Pick<RequestsExtras, 'assignments' | 'timeline'>>;

/** Las piezas de requests que implementa el motor de aprobaciones, sobre la transacción `tx`. */
export function approvalsExtras(
  tx: DbExecutor,
  shared: { readonly clock: Clock; readonly logger: Logger },
): ApprovalsExtras {
  const engine = createApprovalEngine(tx, { clock: shared.clock, logger: shared.logger });
  return {
    clock: shared.clock,
    approvals: engine.starter,
    canceller: engine.canceller,
    assignments: engine.assignments,
    decider: engine.decider,
    corrector: engine.corrector,
    timeline: engine.timeline,
    delivery: engine.delivery,
    logger: shared.logger,
  };
}

/** Para lecturas (Server Components, el worker): sin cliente HTTP real que auditar. */
export function readOnlyRequestsExtras(
  tx: DbExecutor,
  shared: { readonly clock: Clock; readonly logger: Logger },
): RequestsExtras & Required<Pick<RequestsExtras, 'assignments' | 'timeline' | 'stock'>> {
  return {
    client: UNKNOWN_CLIENT,
    ...approvalsExtras(tx, shared),
    ...inventoryExtras(tx, { client: UNKNOWN_CLIENT }),
  };
}
