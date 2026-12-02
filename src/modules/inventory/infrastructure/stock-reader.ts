// Lector de saldos para el buscador del catálogo (E6-H1). Implementa por estructura el puerto
// StockReader de catalog, que no importa inventory; src/composition/catalog.ts los une.
import type { DbExecutor } from '@/db';
import type { CatalogExtras } from '@/modules/catalog';
import type { Ctx } from '@/shared/context';
import { isDomainError } from '@/shared/errors';

import { getStockLevels } from '../application/get-stock-levels';

import { createInventoryDeps } from './deps';

export interface StockReader {
  levels(ctx: Ctx, productIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}

export function createStockReader(tx: DbExecutor, extras: CatalogExtras): StockReader {
  const deps = createInventoryDeps(tx, extras);
  return {
    async levels(ctx, productIds) {
      try {
        const { levels } = await getStockLevels(ctx, { productIds: [...productIds] }, deps);
        return new Map(levels.map((level) => [level.productId, level.quantity]));
      } catch (error) {
        // Sin almacén por defecto no hay stock que mostrar: el buscador sigue funcionando.
        if (isDomainError(error) && error.code === 'NOT_FOUND') return new Map();
        throw error;
      }
    },
  };
}
