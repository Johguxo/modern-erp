// Fábrica de dependencias de inventory (ADR-005): la entrega (o el caso de uso que orquesta, como
// la entrega de un SOF) la arma con la transacción que ya tiene abierta.
import type { DbExecutor } from '@/db';
import type { CatalogExtras } from '@/modules/catalog';

import type { InventoryDeps } from '../application/ports';
import { DEFAULT_NEGATIVE_STOCK_POLICY, type NegativeStockPolicy } from '../domain/balance';

import { createInventoryCatalog } from './catalog-lookup';
import { createDrizzleStockRepository } from './drizzle-stock-repository';

/** Lo que la entrega aporta a inventory (además de la transacción). */
export interface InventoryExtras extends CatalogExtras {
  /** Por omisión `'allow'` (flujo §5); todavía no se lee de tenant_settings.inventory. */
  readonly negativePolicy?: NegativeStockPolicy;
}

export function createInventoryDeps(tx: DbExecutor, extras: InventoryExtras): InventoryDeps {
  return {
    stock: createDrizzleStockRepository(tx),
    catalog: createInventoryCatalog(tx, extras),
    negativePolicy: extras.negativePolicy ?? DEFAULT_NEGATIVE_STOCK_POLICY,
  };
}
