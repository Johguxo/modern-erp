// E7-H1 · Seed de la demo (maestros, usuarios, catálogo y stock) con un AuthAdmin falso y un `tag`
// único: no toca la demo real y `cleanup` borra todo lo creado.
import { randomUUID } from 'node:crypto';

import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { EMPRESA_PRUEBA, GENRENT_DEMO, taggedEmail } from '@/composition/seed/demo-data';
import { seedDemo, SeedError, type SeedDemoResult } from '@/composition/seed/seed-demo';
import { seedRequests } from '@/composition/seed/seed-requests';
import { closeDatabases, getDbAdmin } from '@/db/admin';
import {
  approvalPolicies,
  approvalPolicySteps,
  auditEvents,
  costCenters,
  documentSequences,
  equipment,
  memberships,
  platformAdmins,
  plans,
  products,
  stockLevels,
  stockMovements,
  subscriptions,
  tenantSettings,
  tenants,
  users,
  warehouses,
} from '@/db/schema';
import type { AuthAdmin, CreateAuthUserResult } from '@/shared/ports/auth-admin';

import { createIdentityFixtures } from '../helpers/identity-fixtures';

const fx = createIdentityFixtures();
const PASSWORD = 'contrasena-de-demo-123';

function newTag(): string {
  return `s${randomUUID().replaceAll('-', '').slice(0, 10)}`;
}

type CreateInput = Parameters<AuthAdmin['createUser']>[0];

function fakeAuth(reject?: (input: CreateInput) => boolean) {
  const createUser = vi.fn((input: CreateInput): Promise<CreateAuthUserResult> =>
    Promise.resolve(
      reject?.(input)
        ? { ok: false, reason: 'email_exists' }
        : { ok: true, authUserId: randomUUID() },
    ),
  );
  const deleteUser = vi.fn(() => Promise.resolve());
  const authAdmin: AuthAdmin = { createUser, deleteUser };
  return { authAdmin, createUser, deleteUser };
}

function run(tag: string, authAdmin: AuthAdmin): Promise<SeedDemoResult> {
  const superAdminEmail = `root.${tag}@demo.linkus.pe`;
  fx.trackUserEmail(superAdminEmail);
  for (const tenant of [GENRENT_DEMO, EMPRESA_PRUEBA]) {
    for (const user of tenant.users) fx.trackUserEmail(taggedEmail(user.email, tag));
  }
  return seedDemo({
    db: getDbAdmin(),
    authAdmin,
    logger: new CapturingLogger(),
    clock: new FixedClock(new Date('2026-11-25T15:00:00.000Z')),
    password: PASSWORD,
    superAdminEmail,
    tag,
  });
}

async function seeded(tag: string) {
  const { authAdmin, createUser } = fakeAuth();
  const result = await run(tag, authAdmin);
  if (result.status !== 'seeded') throw new Error('se esperaba status seeded');
  fx.trackTenant(result.genrent.tenantId);
  fx.trackTenant(result.pruebaTenant.tenantId);
  return { result, authAdmin, createUser };
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('valor ausente');
  return value;
}

afterEach(async () => {
  await getDbAdmin().delete(auditEvents).where(eq(auditEvents.action, 'platform_admin.granted'));
  await fx.cleanup();
});

afterAll(closeDatabases);

describe('seedDemo', () => {
  it('crea Genrent demo con plan, ajustes, almacén, secuencia, política y catálogo', async () => {
    const { result } = await seeded(newTag());
    const admin = getDbAdmin();
    const id = result.genrent.tenantId;

    const [tenant] = await admin.select().from(tenants).where(eq(tenants.id, id));
    expect(tenant?.status).toBe('active');
    expect(tenant?.slug).toMatch(/^genrent-demo-/);

    const [sub] = await admin
      .select({ code: plans.code, status: subscriptions.status })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(eq(subscriptions.tenantId, id));
    expect(sub).toEqual({ code: 'business', status: 'active' });

    const [settings] = await admin
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, id));
    expect(settings).toMatchObject({ currency: 'PEN', timezone: 'America/Lima' });

    const wh = await admin.select().from(warehouses).where(eq(warehouses.tenantId, id));
    expect(wh).toHaveLength(1);
    expect(wh[0]?.isDefault).toBe(true);

    const [seq] = await admin
      .select()
      .from(documentSequences)
      .where(eq(documentSequences.tenantId, id));
    expect(seq).toMatchObject({ prefix: 'SOF-', nextNumber: 139 });

    const [policy] = await admin
      .select()
      .from(approvalPolicies)
      .where(eq(approvalPolicies.tenantId, id));
    expect(policy?.name).toBe('SOF estándar');
    const steps = await admin
      .select({ name: approvalPolicySteps.name })
      .from(approvalPolicySteps)
      .where(eq(approvalPolicySteps.tenantId, id))
      .orderBy(approvalPolicySteps.stepOrder);
    expect(steps.map((s) => s.name)).toEqual(['Almacén', 'Gerencia local']);

    expect(await admin.select().from(products).where(eq(products.tenantId, id))).toHaveLength(20);
    expect(await admin.select().from(equipment).where(eq(equipment.tenantId, id))).toHaveLength(5);
    expect(await admin.select().from(costCenters).where(eq(costCenters.tenantId, id))).toHaveLength(
      3,
    );
  });

  it('crea el stock inicial como Jhony con llaves seed:initial', async () => {
    const { result } = await seeded(newTag());
    const admin = getDbAdmin();
    const g = result.genrent;

    const levels = await admin
      .select()
      .from(stockLevels)
      .where(eq(stockLevels.tenantId, g.tenantId));
    const byProduct = new Map(levels.map((l) => [l.productId, l.quantity]));
    expect(byProduct.get(required(g.productIds['FLT-9009']))).toBe('14.000');
    expect(byProduct.get(required(g.productIds['FUS-0063']))).toBe('4.000');
    expect(byProduct.has(required(g.productIds['FLT-5541']))).toBe(false);
    expect(levels).toHaveLength(19);

    const movements = await admin
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.tenantId, g.tenantId));
    expect(movements).toHaveLength(19);
    expect(movements.every((m) => m.type === 'initial')).toBe(true);
    const jhony = required(g.users['jhony']);
    expect(movements.every((m) => m.actorUserId === jhony.id)).toBe(true);
    expect(movements.some((m) => m.idempotencyKey === 'seed:initial:FUS-0063')).toBe(true);
  });

  it('crea usuarios con sus roles y membresías', async () => {
    const tag = newTag();
    const { result, createUser } = await seeded(tag);

    const members = await getDbAdmin()
      .select({ email: users.email, roles: memberships.roles, status: memberships.status })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.tenantId, result.genrent.tenantId));
    const byEmail = new Map(members.map((m) => [m.email, m]));
    expect(members).toHaveLength(6);
    expect(byEmail.get(`ana.torres.${tag}@demo.linkus.pe`)?.roles).toEqual(['admin']);
    expect(byEmail.get(`jhony.paredes.${tag}@demo.linkus.pe`)?.roles).toEqual(['warehouse']);
    expect(byEmail.get(`ruby.salas.${tag}@demo.linkus.pe`)?.roles).toEqual(['approver']);
    expect(byEmail.get(`carlos.mendoza.${tag}@demo.linkus.pe`)?.roles).toEqual(['requester']);
    expect(members.every((m) => m.status === 'active')).toBe(true);
    // 6 de Genrent + 2 de Empresa prueba + el SuperAdmin.
    expect(createUser).toHaveBeenCalledTimes(9);
  });

  it('crea el SuperAdmin con el correo configurado', async () => {
    const tag = newTag();
    await seeded(tag);
    const [user] = await getDbAdmin()
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, `root.${tag}@demo.linkus.pe`));
    const admins = await getDbAdmin()
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.userId, required(user).id));
    expect(admins).toHaveLength(1);
  });

  it('crea Empresa prueba aislada, con plan starter y su propio catálogo', async () => {
    const { result } = await seeded(newTag());
    const admin = getDbAdmin();
    const id = result.pruebaTenant.tenantId;
    expect(id).not.toBe(result.genrent.tenantId);

    const [sub] = await admin
      .select({ code: plans.code })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(eq(subscriptions.tenantId, id));
    expect(sub?.code).toBe('starter');
    expect(await admin.select().from(products).where(eq(products.tenantId, id))).toHaveLength(2);
    expect(await admin.select().from(equipment).where(eq(equipment.tenantId, id))).toHaveLength(1);
    expect(await admin.select().from(costCenters).where(eq(costCenters.tenantId, id))).toHaveLength(
      1,
    );
    const [seq] = await admin
      .select()
      .from(documentSequences)
      .where(eq(documentSequences.tenantId, id));
    expect(seq?.nextNumber).toBe(1);
    const members = await admin
      .select()
      .from(memberships)
      .where(and(eq(memberships.tenantId, id), eq(memberships.status, 'active')));
    expect(members).toHaveLength(2);
  });

  it('una segunda corrida devuelve already_seeded sin crear nada', async () => {
    const tag = newTag();
    const { result, authAdmin, createUser } = await seeded(tag);
    // El seed completo incluye los SOF: sin ellos la demo se considera a medias.
    await seedRequests(
      {
        clock: new FixedClock(new Date('2026-11-25T15:00:00.000Z')),
        logger: new CapturingLogger(),
      },
      { genrent: result.genrent, prueba: result.pruebaTenant },
    );
    const before = createUser.mock.calls.length;
    const second = await run(tag, authAdmin);
    expect(second.status).toBe('already_seeded');
    expect(createUser).toHaveBeenCalledTimes(before);
    const found = await getDbAdmin()
      .select({ id: tenants.id })
      .from(tenants)
      .where(inArray(tenants.slug, [`genrent-demo-${tag}`, `empresa-prueba-${tag}`]));
    expect(found).toHaveLength(2);
  });

  it('si Auth ya tiene la cuenta, corta pidiendo db:reset sin crear tenants', async () => {
    const tag = newTag();
    const ana = `ana.torres.${tag}@demo.linkus.pe`;
    const { authAdmin, deleteUser } = fakeAuth((input) => input.email === ana);

    const failure = await run(tag, authAdmin).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SeedError);
    expect((failure as SeedError).message).toMatch(/pnpm db:reset/);
    expect(deleteUser).not.toHaveBeenCalled();
    const found = await getDbAdmin()
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, `genrent-demo-${tag}`));
    expect(found).toHaveLength(0);
  });

  it('si falla el segundo tenant, no quedan tenants y se borran las cuentas de Auth creadas', async () => {
    const tag = newTag();
    const { authAdmin, createUser, deleteUser } = fakeAuth();
    // Falla controlada: un usuario con el correo de Empresa prueba rompe el índice único al insertarla.
    const clash = taggedEmail(required(EMPRESA_PRUEBA.users[0]).email, tag);
    fx.trackUserEmail(clash);
    await getDbAdmin().insert(users).values({ email: clash, fullName: 'Choque' });

    await expect(run(tag, authAdmin)).rejects.toThrow();
    const found = await getDbAdmin()
      .select({ id: tenants.id })
      .from(tenants)
      .where(inArray(tenants.slug, [`genrent-demo-${tag}`, `empresa-prueba-${tag}`]));
    expect(found).toHaveLength(0);
    // Todas las cuentas de usuarios de los tenants se crearon y se borraron (el SuperAdmin no).
    const tenantAccounts = GENRENT_DEMO.users.length + EMPRESA_PRUEBA.users.length;
    expect(createUser).toHaveBeenCalledTimes(tenantAccounts + 1);
    expect(deleteUser).toHaveBeenCalledTimes(tenantAccounts);
  });

  it('con un seed a medias (maestros sin SOF), la siguiente corrida pide db:reset', async () => {
    const tag = newTag();
    const { authAdmin, createUser } = await seeded(tag);
    const before = createUser.mock.calls.length;

    const failure = await run(tag, authAdmin).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SeedError);
    expect((failure as SeedError).message).toMatch(/pnpm db:reset/);
    expect(createUser).toHaveBeenCalledTimes(before);
  });
});
