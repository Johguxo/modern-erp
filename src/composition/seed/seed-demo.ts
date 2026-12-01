// Seed de la demo (E7-H1): tenants, usuarios, catálogo y stock inicial. Los datos maestros se insertan
// con la conexión dueño (como los fixtures) y reutilizan los pasos de alta del cliente; el stock
// inicial pasa por el caso de uso real `recordMovement`, como Jhony (almacén). Los SOF van en
// seed-requests.ts. Las cuentas de Auth se crean por el puerto AuthAdmin (falso en las pruebas).
import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';

import type { AppDatabase } from '@/db';
import { withTenant } from '@/db';
import {
  costCenters,
  equipment,
  memberships,
  plans,
  products,
  subscriptions,
  tenantSettings,
  tenants,
  users,
  warehouses,
} from '@/db/schema';
import { standardPolicySetupStep } from '@/modules/approvals';
import { defaultWarehouseSetupStep } from '@/modules/catalog';
import {
  bootstrapPlatformAdmin,
  BootstrapError,
  createPlatformStore,
  permissionsFor,
} from '@/modules/identity';
import { createInventoryDeps, recordMovement, recordMovementContract } from '@/modules/inventory';
import { documentSequenceSetupStep } from '@/modules/requests';
import type { Ctx } from '@/shared/context';
import type { AuthAdmin } from '@/shared/ports/auth-admin';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';
import type { Clock } from '@/shared/ports/clock';
import type { Logger } from '@/shared/ports/logger';

import {
  EMPRESA_PRUEBA,
  GENRENT_DEMO,
  taggedEmail,
  taggedName,
  taggedSlug,
  type DemoTenant,
} from './demo-data';

const RESET_HINT = 'Corre `pnpm db:reset` y vuelve a intentar.';

/** Error del seed con un mensaje listo para mostrar al operador. */
export class SeedError extends Error {}

export interface SeedDemoDeps {
  readonly db: AppDatabase;
  readonly authAdmin: AuthAdmin;
  readonly logger: Logger;
  readonly clock: Clock;
  /** Contraseña de todas las cuentas de demo. */
  readonly password: string;
  readonly superAdminEmail: string;
  /** Pruebas: sufijo para slugs y correos únicos. */
  readonly tag?: string;
}

export interface SeededUser {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly roles: readonly Ctx['roles'][number][];
}

export interface SeededTenant {
  readonly tenantId: string;
  readonly slug: string;
  readonly timezone: string;
  readonly warehouseId: string;
  /** Por `key` de DemoUser. */
  readonly users: Readonly<Record<string, SeededUser>>;
  /** Por código. */
  readonly productIds: Readonly<Record<string, string>>;
  readonly equipmentIds: Readonly<Record<string, string>>;
  readonly costCenterIds: Readonly<Record<string, string>>;
}

export type SeedDemoResult =
  | { readonly status: 'already_seeded' }
  | {
      readonly status: 'seeded';
      readonly genrent: SeededTenant;
      readonly pruebaTenant: SeededTenant;
    };

/** Ctx de un usuario sembrado, armado a mano con los permisos de sus roles. */
export function seedCtx(tenant: SeededTenant, user: SeededUser): Ctx {
  return {
    tenantId: tenant.tenantId,
    userId: user.id,
    roles: user.roles,
    permissions: permissionsFor(user.roles),
    locale: 'es-PE',
    timezone: tenant.timezone,
    requestId: `seed-${randomUUID()}`,
    readOnly: false,
  };
}

async function isAlreadySeeded(deps: SeedDemoDeps): Promise<boolean> {
  const [row] = await deps.db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, taggedSlug(GENRENT_DEMO.slug, deps.tag)))
    .limit(1);
  return row !== undefined;
}

async function ensureSuperAdmin(deps: SeedDemoDeps): Promise<void> {
  try {
    await bootstrapPlatformAdmin(
      { email: deps.superAdminEmail, password: deps.password, fullName: 'SuperAdmin LinkUs' },
      { store: createPlatformStore([], deps.db), authAdmin: deps.authAdmin },
    );
  } catch (error) {
    if (error instanceof BootstrapError) {
      throw new SeedError(
        `No se pudo crear el SuperAdmin: la cuenta de Auth ya existe sin usuario en la plataforma. ${RESET_HINT}`,
        { cause: error },
      );
    }
    throw error;
  }
}

/** Crea las cuentas de Auth de un tenant. Devuelve el id de Auth por `key` y los ids creados. */
async function createAuthAccounts(
  deps: SeedDemoDeps,
  tenant: DemoTenant,
  created: string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  for (const user of tenant.users) {
    const email = taggedEmail(user.email, deps.tag);
    const auth = await deps.authAdmin.createUser({
      email,
      password: deps.password,
      fullName: user.fullName,
    });
    if (!auth.ok) {
      throw new SeedError(
        auth.reason === 'email_exists'
          ? `La cuenta ${email} ya existe en Auth sin usuario en la plataforma. ${RESET_HINT}`
          : `Auth rechazó la contraseña de ${email} (demasiado débil). Cambia SEED_DEFAULT_PASSWORD.`,
      );
    }
    created.push(auth.authUserId);
    result.set(user.key, auth.authUserId);
  }
  return result;
}

async function insertTenant(
  deps: SeedDemoDeps,
  tenant: DemoTenant,
  authIds: ReadonlyMap<string, string>,
): Promise<SeededTenant> {
  return deps.db.transaction(async (tx) => {
    const slug = taggedSlug(tenant.slug, deps.tag);
    const [plan] = await tx
      .select({ id: plans.id })
      .from(plans)
      .where(eq(plans.code, tenant.planCode));
    if (!plan) throw new SeedError(`No existe el plan ${tenant.planCode}. ${RESET_HINT}`);

    const [tenantRow] = await tx
      .insert(tenants)
      .values({ name: taggedName(tenant.name, deps.tag), slug })
      .returning({ id: tenants.id });
    if (!tenantRow) throw new Error('tenant no creado');
    const tenantId = tenantRow.id;

    const [settings] = await tx
      .insert(tenantSettings)
      .values({ tenantId, currency: 'PEN', timezone: 'America/Lima' })
      .returning({ timezone: tenantSettings.timezone });
    await tx
      .insert(subscriptions)
      .values({ tenantId, planId: plan.id, status: 'active', overrides: {} });

    // Los mismos pasos que el alta desde la consola de plataforma.
    await defaultWarehouseSetupStep(tx).run({ tenantId });
    await documentSequenceSetupStep(tenant.sequence)(tx).run({ tenantId });
    await standardPolicySetupStep(tx).run({ tenantId });

    const seededUsers: Record<string, SeededUser> = {};
    for (const user of tenant.users) {
      const email = taggedEmail(user.email, deps.tag);
      const [row] = await tx
        .insert(users)
        .values({
          authUserId: authIds.get(user.key) ?? null,
          email,
          fullName: user.fullName,
        })
        .returning({ id: users.id });
      if (!row) throw new Error('usuario no creado');
      await tx.insert(memberships).values({
        tenantId,
        userId: row.id,
        roles: [...user.roles],
        status: 'active',
      });
      seededUsers[user.key] = { id: row.id, email, fullName: user.fullName, roles: user.roles };
    }

    const centerRows = await tx
      .insert(costCenters)
      .values(tenant.costCenters.map((c) => ({ tenantId, code: c.code, name: c.name })))
      .returning({ id: costCenters.id, code: costCenters.code });
    const equipmentRows = await tx
      .insert(equipment)
      .values(tenant.equipment.map((e) => ({ tenantId, code: e.code, name: e.name, type: e.type })))
      .returning({ id: equipment.id, code: equipment.code });
    const productRows = await tx
      .insert(products)
      .values(
        tenant.products.map((p) => ({
          tenantId,
          code: p.code,
          name: p.name,
          unit: p.unit,
          category: p.category,
          referencePrice: p.price,
          currency: p.price === null ? null : 'PEN',
        })),
      )
      .returning({ id: products.id, code: products.code });
    const [warehouse] = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(eq(warehouses.tenantId, tenantId));
    if (!warehouse) throw new Error('almacén por defecto no creado');

    return {
      tenantId,
      slug,
      timezone: settings?.timezone ?? 'America/Lima',
      warehouseId: warehouse.id,
      users: seededUsers,
      productIds: Object.fromEntries(productRows.map((r) => [r.code, r.id])),
      equipmentIds: Object.fromEntries(equipmentRows.map((r) => [r.code, r.id])),
      costCenterIds: Object.fromEntries(centerRows.map((r) => [r.code, r.id])),
    };
  });
}

/** Stock inicial con el caso de uso real, como el usuario de almacén del tenant. */
async function recordInitialStock(demo: DemoTenant, seeded: SeededTenant): Promise<void> {
  const actor = seeded.users[demo.stockActorKey];
  if (!actor) throw new Error(`falta el usuario ${demo.stockActorKey}`);
  const ctx = seedCtx(seeded, actor);
  const items = demo.products.flatMap((p) => {
    const productId = seeded.productIds[p.code];
    if (p.stock === null || productId === undefined) return [];
    return [
      {
        type: 'initial' as const,
        productId,
        quantity: p.stock,
        idempotencyKey: `seed:initial:${p.code}`,
        note: 'Stock inicial de la demo',
      },
    ];
  });
  if (items.length === 0) return;
  const input = recordMovementContract.inputSchema.parse({ items });
  await withTenant(ctx, (tx) =>
    recordMovement(ctx, input, createInventoryDeps(tx, { client: UNKNOWN_CLIENT })),
  );
}

export async function seedDemo(deps: SeedDemoDeps): Promise<SeedDemoResult> {
  if (await isAlreadySeeded(deps)) return { status: 'already_seeded' };

  await ensureSuperAdmin(deps);

  const created: string[] = [];
  let genrent: SeededTenant;
  let pruebaTenant: SeededTenant;
  try {
    const genrentAuth = await createAuthAccounts(deps, GENRENT_DEMO, created);
    const pruebaAuth = await createAuthAccounts(deps, EMPRESA_PRUEBA, created);
    genrent = await insertTenant(deps, GENRENT_DEMO, genrentAuth);
    pruebaTenant = await insertTenant(deps, EMPRESA_PRUEBA, pruebaAuth);
  } catch (error) {
    // Compensación: no dejar cuentas de Auth huérfanas.
    for (const authUserId of created) {
      await deps.authAdmin.deleteUser(authUserId).catch(() => undefined);
    }
    throw error;
  }

  try {
    await recordInitialStock(GENRENT_DEMO, genrent);
    await recordInitialStock(EMPRESA_PRUEBA, pruebaTenant);
  } catch (error) {
    deps.logger.error({ err: error }, 'seed: falló el stock inicial');
    throw new SeedError(`El seed quedó a medias (stock inicial). ${RESET_HINT}`, { cause: error });
  }

  deps.logger.info({ tenants: [genrent.slug, pruebaTenant.slug] }, 'seed: datos maestros listos');
  return { status: 'seeded', genrent, pruebaTenant };
}
