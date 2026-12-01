// Puertos de inventory (E6-H1). La implementación Drizzle (infrastructure/) usa la transacción de
// quien llama (RLS) y además filtra SIEMPRE por tenantId (primera defensa).
import type { Ctx } from '@/shared/context';

import type { NegativeStockPolicy } from '../domain/balance';
import type { MovementType } from '../domain/movement';

/** Un producto del catálogo tal como lo ve la tabla de stock. */
export interface CatalogProduct {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly unit: string;
  readonly active: boolean;
}

/** Lo que inventory necesita del catálogo (otro módulo, solo por su index). */
export interface InventoryCatalog {
  /** Una página de productos (activos o no) ordenada por código; `q` busca en código y nombre. */
  listProducts(
    ctx: Ctx,
    input: { readonly q: string | null; readonly page: number; readonly pageSize: number },
  ): Promise<{ items: readonly CatalogProduct[]; total: number }>;
  /** NotFoundError si el tenant no tiene almacén por defecto. */
  defaultWarehouseId(ctx: Ctx): Promise<string>;
  /** ¿El almacén es del tenant? La FK de los movimientos no mira el tenant. */
  warehouseExists(ctx: Ctx, warehouseId: string): Promise<boolean>;
  /** Ids de `productIds` que existen en el tenant (activos o no). La FK no mira el tenant. */
  existingProductIds(ctx: Ctx, productIds: readonly string[]): Promise<ReadonlySet<string>>;
}

export interface NewMovement {
  readonly warehouseId: string;
  readonly productId: string;
  readonly type: MovementType;
  /** Con signo, numeric(14,3) en texto. */
  readonly quantity: string;
  readonly requestId: string | null;
  readonly requestLineId: string | null;
  readonly actorUserId: string;
  readonly note: string | null;
  readonly idempotencyKey: string | null;
}

export interface StoredMovement extends NewMovement {
  readonly id: string;
}

export interface StockLevel {
  readonly productId: string;
  /** numeric(14,3) en texto; puede ser negativa. */
  readonly quantity: string;
}

export interface StockRepository {
  /**
   * Inserta el movimiento. Si la llave de idempotencia ya existe en el tenant no inserta y devuelve
   * null (`on conflict do nothing`). Corre en la transacción de quien llama.
   */
  insertMovement(tenantId: string, movement: NewMovement): Promise<StoredMovement | null>;
  findMovementByKey(tenantId: string, key: string): Promise<StoredMovement | null>;
  /**
   * Suma `delta` (con signo) al saldo con un upsert atómico y devuelve el saldo resultante. Toma el
   * lock de la fila hasta el final de la transacción.
   */
  applyDelta(
    tenantId: string,
    warehouseId: string,
    productId: string,
    delta: string,
  ): Promise<string>;
  /** Saldos que existen; los productos sin fila no aparecen. */
  levels(
    tenantId: string,
    warehouseId: string,
    productIds: readonly string[],
  ): Promise<StockLevel[]>;
}

export interface InventoryDeps {
  readonly stock: StockRepository;
  readonly catalog: InventoryCatalog;
  readonly negativePolicy: NegativeStockPolicy;
}
