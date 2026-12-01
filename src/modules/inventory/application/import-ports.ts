// Puertos de la importación del stock inicial (E6-H2). Las implementaciones Drizzle usan la
// transacción de withTenant (RLS) y filtran SIEMPRE por tenantId. El job y los movimientos
// comparten esa transacción. Los trabajos viven en `import_jobs`, que administra `catalog`.
import type { ImportJobRepository } from '@/modules/catalog';
import type { AuditLog } from '@/modules/identity';
import type { Ctx } from '@/shared/context';
import type { AfterCommit } from '@/shared/ports/after-commit';
import type { ClientInfo } from '@/shared/ports/client-info';
import type { Clock } from '@/shared/ports/clock';
import type { JobQueue } from '@/shared/ports/job-queue';

import type { InventoryDeps } from './ports';

/** Lo que inventory necesita del catálogo para validar un archivo de stock inicial. */
export interface StockImportCatalog {
  /** NotFoundError si el tenant no tiene almacén por defecto. */
  defaultWarehouseId(ctx: Ctx): Promise<string>;
  /** Productos (activos o no) cuyos códigos están en `codes` (ya normalizados). */
  findProductsByCodes(
    ctx: Ctx,
    codes: readonly string[],
  ): Promise<readonly { readonly id: string; readonly code: string }[]>;
}

/** Libro de movimientos: ¿qué productos ya tienen historia en el almacén? */
export interface MovementHistory {
  /** Ids de `productIds` con cualquier fila en stock_movements del almacén (aunque sumen 0). */
  productsWithMovements(
    tenantId: string,
    warehouseId: string,
    productIds: readonly string[],
  ): Promise<ReadonlySet<string>>;
}

/** Serializa los trabajos de stock inicial de un tenant (pg_advisory_xact_lock, hasta el commit). */
export interface StockImportLock {
  lockTenant(tenantId: string): Promise<void>;
}

interface AuditDeps {
  readonly audit: AuditLog;
  readonly client: ClientInfo;
}

/** Lo que usa la vista previa (la web). */
export interface StockImportValidationDeps {
  readonly catalog: StockImportCatalog;
  readonly history: MovementHistory;
}

export interface StockImportCreateDeps extends StockImportValidationDeps, AuditDeps {
  readonly importJobs: ImportJobRepository;
  readonly queue: JobQueue;
  readonly afterCommit: AfterCommit;
}

/** Lo que usa el worker. */
export interface StockImportProcessDeps extends StockImportValidationDeps, AuditDeps {
  readonly importJobs: ImportJobRepository;
  readonly lock: StockImportLock;
  readonly inventory: InventoryDeps;
}

export interface StockImportQueryDeps {
  readonly importJobs: ImportJobRepository;
  readonly clock: Clock;
}
