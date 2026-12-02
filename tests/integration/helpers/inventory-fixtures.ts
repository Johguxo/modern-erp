// Ayudas de inventario para pruebas de integración (E6-H1): correr casos de uso dentro de
// withTenant con las dependencias armadas como la entrega, y leer el libro y el saldo con
// getDbAdmin() (sin RLS) para comparar.
import { makeCtx } from '@tests/support/ctx';
import { and, eq, sql } from 'drizzle-orm';

import { getDbAdmin } from '@/db/admin';
import { stockLevels, stockMovements } from '@/db/schema';
import { withTenant } from '@/db/with-tenant';
import { createInventoryDeps, type InventoryDeps } from '@/modules/inventory';
import type { Ctx } from '@/shared/context';
import type { Permission } from '@/shared/permissions';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';

import type { RequestsWorld } from './requests-fixtures';

export const INVENTORY_PERMISSIONS: Permission[] = ['inventory.manage', 'requests.deliver'];

/** Ctx del solicitante del mundo, con permisos de inventario. */
export function inventoryCtx(
  world: RequestsWorld,
  permissions: Permission[] = INVENTORY_PERMISSIONS,
): Ctx {
  return makeCtx({ tenantId: world.tenantId, userId: world.userId, permissions });
}

/** Una transacción por llamada (como una petición real): sale con commit si `fn` no lanza. */
export function runInventory<T>(
  ctx: Ctx,
  fn: (deps: InventoryDeps) => Promise<T>,
  extras: { negativePolicy?: 'allow' | 'reject' } = {},
): Promise<T> {
  return withTenant(ctx, (tx) =>
    fn(
      createInventoryDeps(tx, {
        client: UNKNOWN_CLIENT,
        ...(extras.negativePolicy ? { negativePolicy: extras.negativePolicy } : {}),
      }),
    ),
  );
}

/** Saldo guardado (o null si el producto no tiene fila). */
export async function readLevel(world: RequestsWorld, productId: string): Promise<string | null> {
  const [row] = await getDbAdmin()
    .select({ quantity: stockLevels.quantity })
    .from(stockLevels)
    .where(
      and(
        eq(stockLevels.tenantId, world.tenantId),
        eq(stockLevels.warehouseId, world.warehouseId),
        eq(stockLevels.productId, productId),
      ),
    );
  return row?.quantity ?? null;
}

/** Suma de los movimientos del producto: debe coincidir siempre con el saldo. */
export async function sumMovements(world: RequestsWorld, productId: string): Promise<string> {
  const [row] = await getDbAdmin()
    .select({ total: sql<string>`coalesce(sum(${stockMovements.quantity}), 0)::text` })
    .from(stockMovements)
    .where(
      and(eq(stockMovements.tenantId, world.tenantId), eq(stockMovements.productId, productId)),
    );
  return row?.total ?? '0';
}

export async function countMovements(world: RequestsWorld, productId?: string): Promise<number> {
  const rows = await getDbAdmin()
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(
      productId
        ? and(eq(stockMovements.tenantId, world.tenantId), eq(stockMovements.productId, productId))
        : eq(stockMovements.tenantId, world.tenantId),
    );
  return rows.length;
}
