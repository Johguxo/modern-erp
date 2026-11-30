// E6-H1 · Primera defensa: el repositorio de inventario (y la comprobación de productos del
// catálogo) filtran por tenantId por sí solos. Se usan con getDbAdmin() (rol dueño, sin RLS ni
// withTenant): si se quita un eq(tenantId) de la consulta, estas pruebas fallan porque ya no hay RLS
// que tape el error.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { createInventoryCatalog } from '@/modules/inventory/infrastructure/catalog-lookup';
import { createDrizzleStockRepository } from '@/modules/inventory/infrastructure/drizzle-stock-repository';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';

import { createIdentityFixtures } from '../helpers/identity-fixtures';
import { inventoryCtx } from '../helpers/inventory-fixtures';
import { seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
let A: RequestsWorld;
let B: RequestsWorld;

const repo = () => createDrizzleStockRepository(getDbAdmin());

beforeAll(async () => {
  A = await seedRequestsWorld(fx);
  B = await seedRequestsWorld(fx);
  for (const world of [A, B]) {
    await repo().insertMovement(world.tenantId, {
      warehouseId: world.warehouseId,
      productId: world.productIds.filter,
      type: 'initial',
      quantity: '10.000',
      requestId: null,
      requestLineId: null,
      actorUserId: world.userId,
      note: null,
      idempotencyKey: 'shared-key',
    });
    await repo().applyDelta(world.tenantId, world.warehouseId, world.productIds.filter, '10.000');
  }
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('el repositorio de stock filtra por tenantId sin RLS', () => {
  it('findMovementByKey no ve la llave de otro tenant', async () => {
    const found = await repo().findMovementByKey(A.tenantId, 'shared-key');
    expect(found?.warehouseId).toBe(A.warehouseId);
    expect(await repo().findMovementByKey(A.tenantId, 'solo-b')).toBeNull();
  });

  it('levels no devuelve el saldo de otro tenant ni de otro almacén', async () => {
    expect(await repo().levels(A.tenantId, A.warehouseId, [A.productIds.filter])).toEqual([
      { productId: A.productIds.filter, quantity: '10.000' },
    ]);
    expect(await repo().levels(A.tenantId, B.warehouseId, [B.productIds.filter])).toEqual([]);
    expect(await repo().levels(B.tenantId, A.warehouseId, [A.productIds.filter])).toEqual([]);
  });

  it('applyDelta solo suma al saldo de su tenant', async () => {
    const balance = await repo().applyDelta(
      A.tenantId,
      A.warehouseId,
      A.productIds.filter,
      '5.000',
    );
    expect(balance).toBe('15.000');
    expect(await repo().levels(B.tenantId, B.warehouseId, [B.productIds.filter])).toEqual([
      { productId: B.productIds.filter, quantity: '10.000' },
    ]);
  });

  it('el catálogo de inventory no reconoce productos de otro tenant', async () => {
    const lookup = createInventoryCatalog(getDbAdmin(), { client: UNKNOWN_CLIENT });
    const ctx = inventoryCtx(A);
    const existing = await lookup.existingProductIds(ctx, [
      A.productIds.filter,
      B.productIds.filter,
    ]);
    expect([...existing]).toEqual([A.productIds.filter]);
    await expect(lookup.defaultWarehouseId(ctx)).resolves.toBe(A.warehouseId);
  });
});
