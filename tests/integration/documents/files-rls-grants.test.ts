// E5-H1 · RLS y grants de `files` con dos tenants (A y B): sin contexto no se ve nada, dentro de A
// solo se ven filas de A, no se inserta en B, app_user no actualiza ni borra, y los checks de la base.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { getDb } from '@/db/client';
import { files } from '@/db/schema';
import { withTenant } from '@/db/with-tenant';

import { capturePgError, createIdentityFixtures } from '../helpers/identity-fixtures';
import { insertRequest, seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
let A: RequestsWorld;
let B: RequestsWorld;
let requestA = '';
let requestB = '';
let fileA = '';
let fileB = '';

const scopeA = () => ({ tenantId: A.tenantId, userId: A.userId });

const row = (world: RequestsWorld, requestId: string, name: string, version = 1) => ({
  tenantId: world.tenantId,
  entityType: 'request',
  entityId: requestId,
  kind: 'pdf',
  storagePath: `request/${requestId}/${name}`,
  mimeType: 'application/pdf',
  sizeBytes: 1234,
  sourceVersion: version,
  createdBy: world.userId,
});

beforeAll(async () => {
  A = await seedRequestsWorld(fx);
  B = await seedRequestsWorld(fx);
  requestA = await insertRequest(A, { status: 'approved' });
  requestB = await insertRequest(B, { status: 'approved' });
  const admin = getDbAdmin();
  const [a] = await admin
    .insert(files)
    .values(row(A, requestA, 'sof-v1.pdf'))
    .returning({ id: files.id });
  const [b] = await admin
    .insert(files)
    .values(row(B, requestB, 'sof-v1.pdf'))
    .returning({ id: files.id });
  fileA = a?.id ?? '';
  fileB = b?.id ?? '';
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('files · aislamiento entre tenants', () => {
  it('sin withTenant no se ve ninguna fila', async () => {
    expect(await getDb().select({ id: files.id }).from(files)).toHaveLength(0);
  });

  it('dentro de A solo se ven filas de A', async () => {
    const rows = await withTenant(scopeA(), (tx) => tx.select({ id: files.id }).from(files));
    expect(rows.map((r) => r.id)).toContain(fileA);
    expect(rows.map((r) => r.id)).not.toContain(fileB);
  });

  it('dentro de A no se encuentra la fila de B por id', async () => {
    const rows = await withTenant(scopeA(), (tx) =>
      tx.select({ id: files.id }).from(files).where(eq(files.id, fileB)),
    );
    expect(rows).toEqual([]);
  });

  it('insertar con tenant_id de B desde A lo niega RLS', async () => {
    const error = await capturePgError(() =>
      withTenant(scopeA(), (tx) => tx.insert(files).values(row(B, requestB, 'sof-v2.pdf', 2))),
    );
    expect(error.code).toBe('42501');
  });

  it('insertar en A desde A funciona', async () => {
    const inserted = await withTenant(scopeA(), (tx) =>
      tx
        .insert(files)
        .values(row(A, requestA, 'sof-v2.pdf', 2))
        .returning({ id: files.id }),
    );
    expect(inserted).toHaveLength(1);
  });
});

describe('files · grants de app_user', () => {
  it('UPDATE y DELETE se niegan con 42501 (también sobre filas propias)', async () => {
    for (const statement of [
      sql`update files set size_bytes = 1 where id = ${fileA}`,
      sql`delete from files where id = ${fileA}`,
    ]) {
      const error = await capturePgError(() => withTenant(scopeA(), (tx) => tx.execute(statement)));
      expect(error.code).toBe('42501');
      expect(error.message).toContain('permission denied');
    }
  });
});

describe('files · constraints', () => {
  const insertWith = (overrides: Record<string, unknown>) =>
    capturePgError(() =>
      withTenant(scopeA(), (tx) =>
        tx.insert(files).values({ ...row(A, requestA, 'sof-v9.pdf', 9), ...overrides }),
      ),
    );

  it('la misma ruta en el mismo tenant es única (23505)', async () => {
    expect((await insertWith({ storagePath: `request/${requestA}/sof-v1.pdf` })).code).toBe(
      '23505',
    );
  });

  it('rechaza rutas con "..", "//", "/.", "/" inicial, mayúsculas o terminadas en "/" y tamaño 0 (23514)', async () => {
    for (const overrides of [
      { storagePath: 'request/../x.pdf' },
      { storagePath: 'request//x.pdf' },
      { storagePath: 'request/./x.pdf' },
      { storagePath: 'request/.x.pdf' },
      { storagePath: '/request/x.pdf' },
      { storagePath: 'Request/x.pdf' },
      { storagePath: 'request/x/' },
      { sizeBytes: 0 },
      { entityType: 'other' },
      { kind: 'other' },
      { sourceVersion: 0 },
    ]) {
      expect((await insertWith(overrides)).code).toBe('23514');
    }
  });
});
