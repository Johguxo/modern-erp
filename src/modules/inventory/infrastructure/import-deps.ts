// Fábricas de dependencias de la importación del stock inicial (E6-H2), sobre la transacción de
// withTenant. El catálogo se usa solo por su index (ADR-001); los trabajos viven en `import_jobs`
// y se leen con el almacén de `catalog` limitado al tipo `stock`.
import type { DbExecutor } from '@/db';
import {
  createCatalogDeps,
  createImportJobStore,
  findProductsByCodes,
  getDefaultWarehouse,
  type CatalogExtras,
} from '@/modules/catalog';
import { createAuditLogFor } from '@/modules/identity';
import type { AfterCommit } from '@/shared/ports/after-commit';
import type { ClientInfo } from '@/shared/ports/client-info';
import type { Clock } from '@/shared/ports/clock';
import type { JobQueue } from '@/shared/ports/job-queue';

import type {
  StockImportCatalog,
  StockImportCreateDeps,
  StockImportProcessDeps,
  StockImportQueryDeps,
  StockImportValidationDeps,
} from '../application/import-ports';

import { createInventoryDeps } from './deps';
import {
  createDrizzleMovementHistory,
  createDrizzleStockImportLock,
} from './drizzle-import-support';

/** Lo que la entrega aporta a la importación de la web (además de la transacción). */
export interface StockImportExtras {
  readonly client: ClientInfo;
  readonly queue: JobQueue;
  readonly afterCommit: AfterCommit;
}

const STOCK_KINDS = ['stock'] as const;

function createStockImportCatalog(tx: DbExecutor, extras: CatalogExtras): StockImportCatalog {
  const deps = createCatalogDeps(tx, extras);
  return {
    async defaultWarehouseId(ctx) {
      return (await getDefaultWarehouse(ctx, deps)).id;
    },
    findProductsByCodes(ctx, codes) {
      return findProductsByCodes(ctx, { codes }, deps);
    },
  };
}

/** Vista previa: productos por código y libro (el archivo ya se leyó antes de la transacción). */
export function createStockImportReadDeps(
  tx: DbExecutor,
  extras: CatalogExtras,
): StockImportValidationDeps {
  return {
    catalog: createStockImportCatalog(tx, extras),
    history: createDrizzleMovementHistory(tx),
  };
}

/** Confirmar: validar, guardar el trabajo, encolar después del commit. */
export function createStockImportCreateDeps(
  tx: DbExecutor,
  extras: StockImportExtras,
): StockImportCreateDeps {
  return {
    ...createStockImportReadDeps(tx, extras),
    importJobs: createImportJobStore(tx, STOCK_KINDS),
    audit: createAuditLogFor(tx),
    client: extras.client,
    queue: extras.queue,
    afterCommit: extras.afterCommit,
  };
}

/** Estado de un trabajo. */
export function createStockImportQueryDeps(
  tx: DbExecutor,
  extras: { clock: Clock },
): StockImportQueryDeps {
  return { importJobs: createImportJobStore(tx, STOCK_KINDS), clock: extras.clock };
}

/** Worker: validación, movimientos y cierre del trabajo en la misma transacción. */
export function createStockImportProcessDeps(
  tx: DbExecutor,
  extras: { client: ClientInfo },
): StockImportProcessDeps {
  return {
    ...createStockImportReadDeps(tx, extras),
    importJobs: createImportJobStore(tx, STOCK_KINDS),
    lock: createDrizzleStockImportLock(tx),
    inventory: createInventoryDeps(tx, extras),
    audit: createAuditLogFor(tx),
    client: extras.client,
  };
}
