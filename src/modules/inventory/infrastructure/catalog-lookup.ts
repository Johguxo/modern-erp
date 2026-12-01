// Puerto InventoryCatalog sobre el módulo catalog (solo por su index, ADR-001): resuelve el almacén
// por defecto y comprueba que los productos sean del tenant con los casos de uso de lectura del
// catálogo (con su permiso y su RLS).
import type { DbExecutor } from '@/db';
import {
  createCatalogDeps,
  getCatalogLabels,
  getDefaultWarehouse,
  listProducts,
  warehouseExists,
  type CatalogExtras,
} from '@/modules/catalog';

import type { InventoryCatalog } from '../application/ports';

export function createInventoryCatalog(tx: DbExecutor, extras: CatalogExtras): InventoryCatalog {
  const deps = createCatalogDeps(tx, extras);
  return {
    async listProducts(ctx, input) {
      const page = await listProducts(ctx, { ...input, status: 'all' }, deps);
      return {
        items: page.items.map(({ id, code, name, unit, active }) => ({
          id,
          code,
          name,
          unit,
          active,
        })),
        total: page.total,
      };
    },

    async defaultWarehouseId(ctx) {
      return (await getDefaultWarehouse(ctx, deps)).id;
    },

    warehouseExists(ctx, warehouseId) {
      return warehouseExists(ctx, warehouseId, deps);
    },

    async existingProductIds(ctx, productIds) {
      const labels = await getCatalogLabels(
        ctx,
        { equipmentIds: [], costCenterIds: [], productIds },
        deps,
      );
      return new Set(labels.products.map((product) => product.id));
    },
  };
}
