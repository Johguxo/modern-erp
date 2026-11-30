// Saldo y libro de movimientos del tenant activo, sobre la transacción de quien llama. app_user solo
// inserta movimientos y solo cambia cantidad y fecha del saldo (grants de 0026). Todo filtra por
// tenantId además de la RLS (primera defensa).
import { and, eq, inArray, sql } from 'drizzle-orm';

import { isNumericOutOfRange, type DbExecutor } from '@/db';
import { stockLevels, stockMovements } from '@/db/schema';
import { ValidationError } from '@/shared/errors';

import type { StockRepository, StoredMovement } from '../application/ports';
import type { MovementType } from '../domain/movement';

const movementColumns = {
  id: stockMovements.id,
  warehouseId: stockMovements.warehouseId,
  productId: stockMovements.productId,
  type: stockMovements.type,
  quantity: stockMovements.quantity,
  requestId: stockMovements.requestId,
  requestLineId: stockMovements.requestLineId,
  actorUserId: stockMovements.actorUserId,
  note: stockMovements.note,
  idempotencyKey: stockMovements.idempotencyKey,
};

type MovementRow = Omit<StoredMovement, 'type'> & { type: string };

const toStored = (row: MovementRow): StoredMovement => ({
  ...row,
  type: row.type as MovementType,
});

/** Un saldo que no cabe en numeric(14,3) es un error del usuario (cantidades enormes), no del sistema. */
function quantityOutOfRange(error: unknown): never {
  if (isNumericOutOfRange(error)) {
    throw new ValidationError({
      reason: 'quantity_out_of_range',
      message: 'Quantity out of range',
      cause: error,
    });
  }
  throw error;
}

export function createDrizzleStockRepository(db: DbExecutor): StockRepository {
  return {
    async insertMovement(tenantId, movement) {
      try {
        const [row] = await db
          .insert(stockMovements)
          .values({ tenantId, ...movement })
          .onConflictDoNothing({
            target: [stockMovements.tenantId, stockMovements.idempotencyKey],
            where: sql`${stockMovements.idempotencyKey} is not null`,
          })
          .returning(movementColumns);
        return row ? toStored(row) : null;
      } catch (error) {
        return quantityOutOfRange(error);
      }
    },

    async findMovementByKey(tenantId, key) {
      const [row] = await db
        .select(movementColumns)
        .from(stockMovements)
        .where(and(eq(stockMovements.tenantId, tenantId), eq(stockMovements.idempotencyKey, key)))
        .limit(1);
      return row ? toStored(row) : null;
    },

    async applyDelta(tenantId, warehouseId, productId, delta) {
      try {
        const [row] = await db
          .insert(stockLevels)
          .values({ tenantId, warehouseId, productId, quantity: delta })
          .onConflictDoUpdate({
            target: [stockLevels.tenantId, stockLevels.warehouseId, stockLevels.productId],
            set: {
              quantity: sql`${stockLevels.quantity} + excluded.quantity`,
              updatedAt: sql`now()`,
            },
          })
          .returning({ quantity: stockLevels.quantity });
        if (!row) throw new Error('Stock level upsert returned no row');
        return row.quantity;
      } catch (error) {
        return quantityOutOfRange(error);
      }
    },

    async levels(tenantId, warehouseId, productIds) {
      if (productIds.length === 0) return [];
      return db
        .select({ productId: stockLevels.productId, quantity: stockLevels.quantity })
        .from(stockLevels)
        .where(
          and(
            eq(stockLevels.tenantId, tenantId),
            eq(stockLevels.warehouseId, warehouseId),
            inArray(stockLevels.productId, [...productIds]),
          ),
        );
    },
  };
}
