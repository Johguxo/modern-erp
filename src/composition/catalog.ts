// Composición de catalog con inventory (E6-H1, ADR-001): el buscador de productos muestra el stock
// del almacén por defecto. catalog define el puerto StockReader y el módulo inventory lo implementa
// por estructura (sin importarse entre sí); aquí se unen, sobre la misma transacción `tx`.
import type { DbExecutor } from '@/db';
import { createCatalogDeps, type CatalogExtras, type ProductSearchDeps } from '@/modules/catalog';
import { createStockReader } from '@/modules/inventory';

export function createProductSearchDeps(tx: DbExecutor, extras: CatalogExtras): ProductSearchDeps {
  return {
    products: createCatalogDeps(tx, extras).products,
    stock: createStockReader(tx, extras),
  };
}
