// E6-H2 · listStock con la base real: todos los productos (inactivos incluidos) por código, saldo
// null sin fila, búsqueda, paginación y aislamiento entre dos tenants (A y B).
import { makeCtx } from '@tests/support/ctx';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { products } from '@/db/schema';
import { listStock, recordMovement } from '@/modules/inventory';
import { listStockContract, recordMovementContract } from '@/modules/inventory/contracts';

import { createIdentityFixtures } from '../helpers/identity-fixtures';
import { inventoryCtx, runInventory } from '../helpers/inventory-fixtures';
import { seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
let A: RequestsWorld;
let B: RequestsWorld;

const ctxOf = (world: RequestsWorld) =>
  makeCtx({
    tenantId: world.tenantId,
    userId: world.userId,
    permissions: ['inventory.manage'],
  });
const list = (world: RequestsWorld, input: Record<string, unknown> = {}) => {
  const ctx = ctxOf(world);
  return runInventory(ctx, (deps) =>
    listStock(ctx, listStockContract.inputSchema.parse(input), deps),
  );
};

beforeAll(async () => {
  A = await seedRequestsWorld(fx);
  B = await seedRequestsWorld(fx);
  await getDbAdmin()
    .update(products)
    .set({ active: false })
    .where(eq(products.id, A.productIds.usd));
  for (const world of [A, B]) {
    const ctx = inventoryCtx(world);
    await runInventory(ctx, (deps) =>
      recordMovement(
        ctx,
        recordMovementContract.inputSchema.parse({
          items: [
            {
              type: 'initial',
              productId: world.productIds.filter,
              quantity: world === A ? '14' : '99',
            },
          ],
        }),
        deps,
      ),
    );
  }
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('listStock', () => {
  it('lists every product by code, with null when there is no balance row', async () => {
    const page = await list(A);
    expect(page.items.map((i) => [i.code, i.stock, i.active])).toEqual([
      ['FIL-1', '14.000', true],
      ['PER-2', null, true],
      ['SIN-3', null, true],
      ['USD-4', null, false],
    ]);
    expect(page.total).toBe(4);
  });

  it('searches by code or name', async () => {
    expect((await list(A, { q: 'fil' })).items.map((i) => i.code)).toEqual(['FIL-1']);
    expect((await list(A, { q: 'zzz' })).items).toEqual([]);
  });

  it('paginates', async () => {
    const first = await list(A, { page: 1, pageSize: 3 });
    const second = await list(A, { page: 2, pageSize: 3 });
    expect(first.items.map((i) => i.code)).toEqual(['FIL-1', 'PER-2', 'SIN-3']);
    expect(second.items.map((i) => i.code)).toEqual(['USD-4']);
    expect(second.total).toBe(4);
  });

  it('does not mix balances of another tenant', async () => {
    expect((await list(A)).items.find((i) => i.code === 'FIL-1')?.stock).toBe('14.000');
    expect((await list(B)).items.find((i) => i.code === 'FIL-1')?.stock).toBe('99.000');
    expect((await list(B)).total).toBe(4);
    const idsOfA = (await list(A)).items.map((i) => i.id);
    expect(idsOfA).not.toContain(B.productIds.filter);
    expect(idsOfA).toContain(A.productIds.filter);
  });
});
