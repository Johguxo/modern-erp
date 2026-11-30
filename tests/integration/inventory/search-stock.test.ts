// E6-H1 · El buscador del catálogo muestra el stock del almacén por defecto, unido en
// src/composition/catalog.ts: con saldo, sin saldo (null, no cero), negativo, sin almacén por
// defecto y sin mezclar el saldo de otro tenant.
import { makeCtx } from '@tests/support/ctx';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { warehouses } from '@/db/schema';
import { withTenant } from '@/db/with-tenant';
import { createProductSearchDeps } from '@/composition/catalog';
import { searchProducts } from '@/modules/catalog';
import { recordMovement } from '@/modules/inventory';
import { recordMovementContract } from '@/modules/inventory/contracts';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';

import { createIdentityFixtures } from '../helpers/identity-fixtures';
import { inventoryCtx, runInventory } from '../helpers/inventory-fixtures';
import { seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
let A: RequestsWorld;
let B: RequestsWorld;

const input = (items: unknown[]) => recordMovementContract.inputSchema.parse({ items });
const search = (world: RequestsWorld, q: string) => {
  const ctx = makeCtx({
    tenantId: world.tenantId,
    userId: world.userId,
    permissions: ['requests.create'],
  });
  return withTenant(ctx, (tx) =>
    searchProducts(ctx, { q, limit: 20 }, createProductSearchDeps(tx, { client: UNKNOWN_CLIENT })),
  ).then((result) => new Map(result.items.map((item) => [item.code, item.stock])));
};

beforeAll(async () => {
  A = await seedRequestsWorld(fx);
  B = await seedRequestsWorld(fx);
  const ctxA = inventoryCtx(A);
  await runInventory(ctxA, (deps) =>
    recordMovement(
      ctxA,
      input([
        { type: 'initial', productId: A.productIds.filter, quantity: '14' },
        { type: 'adjustment', productId: A.productIds.bolt, quantity: '-2.5' },
        { type: 'initial', productId: A.productIds.usd, quantity: '0.5' },
        { type: 'adjustment', productId: A.productIds.usd, quantity: '-0.5' },
      ]),
      deps,
    ),
  );
  const ctxB = inventoryCtx(B);
  await runInventory(ctxB, (deps) =>
    recordMovement(
      ctxB,
      input([{ type: 'initial', productId: B.productIds.noPrice, quantity: '99' }]),
      deps,
    ),
  );
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('searchProducts con stock', () => {
  it('muestra el saldo, el negativo, el cero real y null cuando no hay fila', async () => {
    const stock = await search(A, '');
    expect(stock.get('FIL-1')).toBe('14.000');
    expect(stock.get('PER-2')).toBe('-2.500');
    expect(stock.get('USD-4')).toBe('0.000');
    expect(stock.get('SIN-3')).toBeNull();
  });

  it('no mezcla el saldo de otro tenant', async () => {
    const stockB = await search(B, '');
    expect(stockB.get('SIN-3')).toBe('99.000');
    expect(stockB.get('FIL-1')).toBeNull();
    const stockA = await search(A, '');
    expect(stockA.get('SIN-3')).toBeNull();
  });

  it('sin almacén por defecto todos van en null y la búsqueda sigue funcionando', async () => {
    await getDbAdmin()
      .update(warehouses)
      .set({ isDefault: false })
      .where(eq(warehouses.tenantId, B.tenantId));
    const stock = await search(B, '');
    expect(stock.size).toBe(4);
    expect([...stock.values()].every((value) => value === null)).toBe(true);
  });
});
