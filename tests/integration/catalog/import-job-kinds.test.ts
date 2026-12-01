// E6-H2 · El almacén de trabajos de catálogo, limitado a sus tipos, no ve ni bloquea ni modifica
// un trabajo `stock` del mismo tenant; el de stock, a su vez, no ve los de catálogo.
import { makeCtx } from '@tests/support/ctx';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { importJobs } from '@/db/schema';
import { withTenant } from '@/db/with-tenant';
import { createImportJobStore } from '@/modules/catalog';

import { createIdentityFixtures } from '../helpers/identity-fixtures';
import { seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
let A: RequestsWorld;
let stockJobId: string;
let productsJobId: string;

const inTenant = <T>(fn: (tx: Parameters<typeof createImportJobStore>[0]) => Promise<T>) =>
  withTenant(makeCtx({ tenantId: A.tenantId, userId: A.userId }), fn);

beforeAll(async () => {
  A = await seedRequestsWorld(fx);
  const rows = await getDbAdmin()
    .insert(importJobs)
    .values([
      { tenantId: A.tenantId, kind: 'stock', createdBy: A.userId, payload: { rows: [] } },
      { tenantId: A.tenantId, kind: 'products', createdBy: A.userId, payload: { rows: [] } },
    ])
    .returning({ id: importJobs.id, kind: importJobs.kind });
  stockJobId = rows.find((row) => row.kind === 'stock')?.id ?? '';
  productsJobId = rows.find((row) => row.kind === 'products')?.id ?? '';
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('createImportJobStore kind filter', () => {
  it('catalog store neither finds, locks, completes nor fails a stock job of the same tenant', async () => {
    await inTenant(async (tx) => {
      const store = createImportJobStore(tx, ['products', 'equipment']);
      expect(await store.findById(A.tenantId, stockJobId)).toBeNull();
      expect(await store.lockById(A.tenantId, stockJobId)).toBeNull();
      await store.complete(A.tenantId, stockJobId, { summary: {}, errors: [] });
      await store.fail(A.tenantId, stockJobId, 'x');
      expect((await store.findById(A.tenantId, productsJobId))?.kind).toBe('products');
    });
    const [row] = await getDbAdmin()
      .select({ status: importJobs.status })
      .from(importJobs)
      .where(eq(importJobs.id, stockJobId));
    expect(row?.status).toBe('pending');
  });

  it('stock store does not see a catalog job and refuses to create one', async () => {
    await inTenant(async (tx) => {
      const store = createImportJobStore(tx, ['stock']);
      expect(await store.findById(A.tenantId, productsJobId)).toBeNull();
      expect((await store.findById(A.tenantId, stockJobId))?.kind).toBe('stock');
      await expect(
        store.create(A.tenantId, { kind: 'products', createdBy: A.userId, payload: {} }),
      ).rejects.toThrow();
    });
  });
});
