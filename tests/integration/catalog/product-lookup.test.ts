// E6-H2 · findProductsByCodes y listProductLabels con la base real: activos e inactivos, códigos
// sin importar mayúsculas y aislamiento entre dos tenants (A y B).
import { makeCtx } from '@tests/support/ctx';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { products } from '@/db/schema';
import { withTenant } from '@/db/with-tenant';
import { createCatalogDeps, findProductsByCodes, listProductLabels } from '@/modules/catalog';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';

import { createIdentityFixtures } from '../helpers/identity-fixtures';
import { seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
let A: RequestsWorld;
let B: RequestsWorld;

const ctxOf = (world: RequestsWorld) =>
  makeCtx({ tenantId: world.tenantId, userId: world.userId, permissions: ['inventory.manage'] });
const run = <T>(
  world: RequestsWorld,
  fn: (deps: ReturnType<typeof createCatalogDeps>) => Promise<T>,
) => withTenant(ctxOf(world), (tx) => fn(createCatalogDeps(tx, { client: UNKNOWN_CLIENT })));

beforeAll(async () => {
  A = await seedRequestsWorld(fx);
  B = await seedRequestsWorld(fx);
  await getDbAdmin()
    .update(products)
    .set({ active: false })
    .where(eq(products.id, A.productIds.usd));
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('findProductsByCodes', () => {
  it('finds active and inactive products by code, case-insensitively', async () => {
    const found = await run(A, (deps) =>
      findProductsByCodes(ctxOf(A), { codes: ['fil-1', 'USD-4', 'NOPE-9'] }, deps),
    );
    expect(found.map((p) => [p.code, p.active])).toEqual([
      ['FIL-1', true],
      ['USD-4', false],
    ]);
  });

  it('does not see products of another tenant', async () => {
    const fromA = await run(A, (deps) => findProductsByCodes(ctxOf(A), { codes: ['FIL-1'] }, deps));
    const fromB = await run(B, (deps) => findProductsByCodes(ctxOf(B), { codes: ['FIL-1'] }, deps));
    expect(fromA[0]?.id).toBe(A.productIds.filter);
    expect(fromB[0]?.id).toBe(B.productIds.filter);
    expect(fromA[0]?.id).not.toBe(fromB[0]?.id);
  });
});

describe('listProductLabels', () => {
  it('returns labels of own products and ignores ids of another tenant', async () => {
    const labels = await run(A, (deps) =>
      listProductLabels(
        ctxOf(A),
        { productIds: [A.productIds.filter, A.productIds.usd, B.productIds.filter] },
        deps,
      ),
    );
    expect(labels.map((l) => l.code).sort()).toEqual(['FIL-1', 'USD-4']);
    expect(labels.map((l) => l.id)).not.toContain(B.productIds.filter);
  });
});
