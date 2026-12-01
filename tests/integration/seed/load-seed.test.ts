// E7-H1 · Carga `--load` con un `count` pequeño: N exactas, números únicos, líneas coherentes,
// checks de la base y sin duplicar en una segunda corrida. Siembra la demo con `tag` único.
import { randomUUID } from 'node:crypto';

import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';
import { and, eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { EMPRESA_PRUEBA, GENRENT_DEMO, taggedEmail } from '@/composition/seed/demo-data';
import { seedCtx, seedDemo, SeedError, type SeededTenant } from '@/composition/seed/seed-demo';
import { seedLoad } from '@/composition/seed/seed-load';
import { closeDatabases, getDbAdmin } from '@/db/admin';
import { auditEvents, documentSequences, requestLines, requests } from '@/db/schema';
import { withTenant } from '@/db/with-tenant';
import type { AuthAdmin } from '@/shared/ports/auth-admin';

import { createIdentityFixtures } from '../helpers/identity-fixtures';

const fx = createIdentityFixtures();
const clock = new FixedClock(new Date('2026-11-25T15:00:00.000Z'));
const logger = new CapturingLogger();
const COUNT = 60;

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('valor ausente');
  return value;
}

let tag: string;
let genrent: SeededTenant;
let prueba: SeededTenant;
let pruebaId: string;

beforeAll(async () => {
  tag = `s${randomUUID().replaceAll('-', '').slice(0, 10)}`;
  const superAdminEmail = `root.${tag}@demo.linkus.pe`;
  fx.trackUserEmail(superAdminEmail);
  for (const tenant of [GENRENT_DEMO, EMPRESA_PRUEBA]) {
    for (const user of tenant.users) fx.trackUserEmail(taggedEmail(user.email, tag));
  }
  const authAdmin: AuthAdmin = {
    createUser: vi.fn(() => Promise.resolve({ ok: true as const, authUserId: randomUUID() })),
    deleteUser: vi.fn(() => Promise.resolve()),
  };
  const result = await seedDemo({
    db: getDbAdmin(),
    authAdmin,
    logger,
    clock,
    password: 'contrasena-de-demo-123',
    superAdminEmail,
    tag,
  });
  if (result.status !== 'seeded') throw new Error('se esperaba status seeded');
  genrent = result.genrent;
  prueba = result.pruebaTenant;
  pruebaId = prueba.tenantId;
  fx.trackTenant(genrent.tenantId);
  fx.trackTenant(pruebaId);
});

afterAll(async () => {
  await getDbAdmin().delete(auditEvents).where(eq(auditEvents.action, 'platform_admin.granted'));
  await fx.cleanup();
  await closeDatabases();
});

const loadDeps = () => ({ db: getDbAdmin(), logger, clock, count: COUNT, tag });

describe('seedLoad', () => {
  it('inserta exactamente N solicitudes CARGA-* con números únicos y estados variados', async () => {
    const result = await seedLoad(loadDeps());
    expect(result).toEqual({ status: 'loaded', count: COUNT });

    const rows = await getDbAdmin()
      .select({ number: requests.number, status: requests.status, tenantId: requests.tenantId })
      .from(requests)
      .where(
        and(eq(requests.tenantId, genrent.tenantId), like(requests.reason, 'Solicitud de carga %')),
      );
    expect(rows).toHaveLength(COUNT);
    expect(new Set(rows.map((r) => r.status))).toEqual(
      new Set(['draft', 'in_approval', 'approved', 'rejected', 'delivered', 'changes_requested']),
    );
    const numbers = rows.flatMap((r) => (r.number === null ? [] : [r.number]));
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers.every((n) => /^CARGA-\d{5}$/.test(n))).toBe(true);
    // Los borradores no tienen número; el resto sí.
    expect(rows.filter((r) => r.status === 'draft').every((r) => r.number === null)).toBe(true);
    expect(rows.filter((r) => r.status !== 'draft').every((r) => r.number !== null)).toBe(true);
  });

  it('cada solicitud tiene de 1 a 3 líneas y el total es la suma de los subtotales', async () => {
    const mismatch = await getDbAdmin().execute<{ n: number }>(sql`
      select count(*)::int as n
      from requests r
      where r.tenant_id = ${genrent.tenantId}::uuid and r.reason like 'Solicitud de carga %'
        and (
          (select count(*) from request_lines l where l.request_id = r.id) not between 1 and 3
          or r.total_amount <> (select sum(l.subtotal) from request_lines l where l.request_id = r.id)
        )
    `);
    expect(mismatch[0]?.n).toBe(0);
    const lines = await getDbAdmin()
      .select({ id: requestLines.id })
      .from(requestLines)
      .where(eq(requestLines.tenantId, genrent.tenantId));
    expect(lines.length).toBeGreaterThanOrEqual(COUNT);
  });

  it('no toca la secuencia SOF ni otros tenants', async () => {
    const [seq] = await getDbAdmin()
      .select()
      .from(documentSequences)
      .where(eq(documentSequences.tenantId, genrent.tenantId));
    expect(seq).toMatchObject({ nextNumber: 139, lastIssuedNumber: null });
    const other = await getDbAdmin().select().from(requests).where(eq(requests.tenantId, pruebaId));
    expect(other).toHaveLength(0);
  });

  it('Empresa prueba no ve ninguna solicitud CARGA-*', async () => {
    const admin = seedCtx(prueba, required(prueba.users['admin']));
    const visible = await withTenant(admin, (tx) =>
      tx.select({ number: requests.number }).from(requests),
    );
    expect(visible.filter((r) => r.number?.startsWith('CARGA-'))).toHaveLength(0);
    expect(visible).toHaveLength(0);
  });

  it('una segunda corrida no duplica', async () => {
    expect(await seedLoad(loadDeps())).toEqual({ status: 'already_loaded' });
    const rows = await getDbAdmin()
      .select({ id: requests.id })
      .from(requests)
      .where(eq(requests.tenantId, genrent.tenantId));
    expect(rows).toHaveLength(COUNT);
  });

  it('sin la demo sembrada, pide correr db:seed', async () => {
    await expect(seedLoad({ ...loadDeps(), tag: `x${tag}` })).rejects.toBeInstanceOf(SeedError);
  });
});
