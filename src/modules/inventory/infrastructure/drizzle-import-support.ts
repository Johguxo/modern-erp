// Soporte de base de datos de la importación del stock inicial (E6-H2), sobre la transacción de
// withTenant: historia del libro por producto y el lock por tenant. Filtra SIEMPRE por tenantId
// además de la RLS (primera defensa).
import { and, eq, inArray, sql } from 'drizzle-orm';

import type { DbExecutor } from '@/db';
import { stockMovements } from '@/db/schema';

import type { MovementHistory, StockImportLock } from '../application/import-ports';

export function createDrizzleMovementHistory(db: DbExecutor): MovementHistory {
  return {
    async productsWithMovements(tenantId, warehouseId, productIds) {
      if (productIds.length === 0) return new Set();
      const rows = await db
        .selectDistinct({ productId: stockMovements.productId })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.tenantId, tenantId),
            eq(stockMovements.warehouseId, warehouseId),
            inArray(stockMovements.productId, [...productIds]),
          ),
        );
      return new Set(rows.map((row) => row.productId));
    },
  };
}

export function createDrizzleStockImportLock(db: DbExecutor): StockImportLock {
  return {
    async lockTenant(tenantId) {
      await db.execute(
        sql`select pg_advisory_xact_lock(hashtext('stock-import:' || ${tenantId}::text))`,
      );
    },
  };
}
