// Datos de identity para pruebas de integración (E1-H1). Se crean con getDbAdmin() (sin RLS),
// con slugs y correos aleatorios en minúsculas para no chocar con otras corridas ni con el seed,
// y `cleanup()` borra todo lo creado en orden de FKs.
import { randomUUID } from 'node:crypto';

import { eq, inArray } from 'drizzle-orm';

import { getDbAdmin } from '@/db/admin';
import { pgErrorCode } from '@/db/errors';
import {
  approvalEvents,
  approvalInstances,
  approvalPolicies,
  approvalPolicySteps,
  approvalStepAssignees,
  approvalSteps,
  auditEvents,
  costCenters,
  documentSequences,
  equipment,
  files,
  importJobs,
  invitations,
  memberships,
  platformAdmins,
  products,
  requestLineRevisions,
  requestLines,
  requests,
  stockLevels,
  stockMovements,
  plans,
  subscriptions,
  tenantSettings,
  tenants,
  warehouses,
  users,
} from '@/db/schema';
import type { Role } from '@/shared/permissions';

type TenantStatus = 'active' | 'suspended' | 'cancelled';
type SubscriptionStatus = 'trial' | 'active' | 'past_due' | 'suspended' | 'cancelled';

/** Fechas fijas lejanas: no dependen de la hora real. */
export const FAR_FUTURE = new Date('2999-01-01T00:00:00.000Z');
export const FAR_PAST = new Date('2000-01-01T00:00:00.000Z');

const shortId = (): string => randomUUID().replaceAll('-', '').slice(0, 12);

export const randomSlug = (): string => `t-${shortId()}`;
export const randomEmail = (): string => `u-${shortId()}@test.linkus.pe`;

export interface IdentityFixtures {
  tenant(opts?: {
    status?: TenantStatus;
    slug?: string;
    name?: string;
  }): Promise<{ id: string; slug: string }>;
  user(opts?: { email?: string; status?: 'active' | 'disabled'; authUserId?: string }): Promise<{
    id: string;
    email: string;
  }>;
  membership(
    tenantId: string,
    userId: string,
    opts?: { roles?: string[]; status?: 'active' | 'disabled' },
  ): Promise<{ id: string }>;
  invitation(
    tenantId: string,
    opts?: {
      email?: string;
      roles?: string[];
      expiresAt?: Date;
      acceptedAt?: Date | null;
      tokenHash?: string;
      invitedBy?: string;
    },
  ): Promise<{ id: string; email: string }>;
  subscription(
    tenantId: string,
    planCode: 'starter' | 'business' | 'enterprise',
    opts?: { status?: SubscriptionStatus; overrides?: unknown },
  ): Promise<{ id: string }>;
  settings(tenantId: string, opts?: { timezone?: string }): Promise<void>;
  /** Marca al usuario como SuperAdmin (platform_admins). */
  platformAdmin(userId: string): Promise<void>;
  auditEvent(tenantId: string, opts?: { action?: string }): Promise<{ id: string }>;
  /** Registra un tenant creado por fuera del helper para borrarlo en cleanup. */
  trackTenant(id: string): void;
  /**
   * Registra el correo de un usuario que crea el código bajo prueba (p. ej. al aceptar una
   * invitación): cleanup lo busca por correo y lo borra con sus membresías y auditoría.
   */
  trackUserEmail(email: string): void;
  cleanup(): Promise<void>;
}

export function createIdentityFixtures(): IdentityFixtures {
  const tenantIds: string[] = [];
  const userIds: string[] = [];
  const userEmails: string[] = [];
  const db = () => getDbAdmin();

  return {
    async tenant(opts = {}) {
      const slug = opts.slug ?? randomSlug();
      const [row] = await db()
        .insert(tenants)
        .values({ name: opts.name ?? `Tenant ${slug}`, slug, status: opts.status ?? 'active' })
        .returning({ id: tenants.id });
      if (!row) throw new Error('tenant no creado');
      tenantIds.push(row.id);
      return { id: row.id, slug };
    },

    async user(opts = {}) {
      const email = opts.email ?? randomEmail();
      const [row] = await db()
        .insert(users)
        .values({
          email,
          fullName: `User ${email}`,
          status: opts.status ?? 'active',
          authUserId: opts.authUserId ?? null,
        })
        .returning({ id: users.id });
      if (!row) throw new Error('user no creado');
      userIds.push(row.id);
      return { id: row.id, email };
    },

    async membership(tenantId, userId, opts = {}) {
      const [row] = await db()
        .insert(memberships)
        .values({
          tenantId,
          userId,
          roles: opts.roles ?? (['requester'] satisfies Role[]),
          status: opts.status ?? 'active',
        })
        .returning({ id: memberships.id });
      if (!row) throw new Error('membership no creada');
      return row;
    },

    async invitation(tenantId, opts = {}) {
      const email = opts.email ?? randomEmail();
      const [row] = await db()
        .insert(invitations)
        .values({
          tenantId,
          email,
          roles: opts.roles ?? ['requester'],
          tokenHash: opts.tokenHash ?? `hash-${randomUUID()}`,
          expiresAt: opts.expiresAt ?? FAR_FUTURE,
          acceptedAt: opts.acceptedAt ?? null,
          invitedBy: opts.invitedBy ?? null,
        })
        .returning({ id: invitations.id });
      if (!row) throw new Error('invitation no creada');
      return { id: row.id, email };
    },

    async subscription(tenantId, planCode, opts = {}) {
      const [plan] = await db()
        .select({ id: plans.id })
        .from(plans)
        .where(eq(plans.code, planCode));
      if (!plan) throw new Error(`plan ${planCode} no existe (¿falta la migración 0003?)`);
      const [row] = await db()
        .insert(subscriptions)
        .values({
          tenantId,
          planId: plan.id,
          status: opts.status ?? 'active',
          overrides: opts.overrides ?? {},
        })
        .returning({ id: subscriptions.id });
      if (!row) throw new Error('subscription no creada');
      return row;
    },

    async settings(tenantId, opts = {}) {
      await db()
        .insert(tenantSettings)
        .values({ tenantId, ...(opts.timezone ? { timezone: opts.timezone } : {}) });
    },

    async platformAdmin(userId) {
      await db().insert(platformAdmins).values({ userId });
    },

    async auditEvent(tenantId, opts = {}) {
      const [row] = await db()
        .insert(auditEvents)
        .values({
          tenantId,
          actorType: 'system',
          action: opts.action ?? 'test.fixture',
          entityType: 'tenant',
          entityId: tenantId,
        })
        .returning({ id: auditEvents.id });
      if (!row) throw new Error('audit_event no creado');
      return row;
    },

    trackTenant(id) {
      tenantIds.push(id);
    },

    trackUserEmail(email) {
      userEmails.push(email);
    },

    async cleanup() {
      const admin = db();
      if (userEmails.length > 0) {
        const created = await admin
          .select({ id: users.id })
          .from(users)
          .where(inArray(users.email, userEmails));
        for (const { id } of created) if (!userIds.includes(id)) userIds.push(id);
      }
      if (tenantIds.length > 0) {
        // Aprobaciones (E4-H2): eventos, asignados, pasos e instancias apuntan a las solicitudes.
        await admin.delete(approvalEvents).where(inArray(approvalEvents.tenantId, tenantIds));
        await admin
          .delete(approvalStepAssignees)
          .where(inArray(approvalStepAssignees.tenantId, tenantIds));
        await admin.delete(approvalSteps).where(inArray(approvalSteps.tenantId, tenantIds));
        await admin.delete(approvalInstances).where(inArray(approvalInstances.tenantId, tenantIds));
        // Archivos (E5-H1): apuntan a users (created_by).
        await admin.delete(files).where(inArray(files.tenantId, tenantIds));
        // Inventario (E6-H1): los movimientos apuntan a solicitudes, líneas, productos y usuarios.
        await admin.delete(stockMovements).where(inArray(stockMovements.tenantId, tenantIds));
        await admin.delete(stockLevels).where(inArray(stockLevels.tenantId, tenantIds));
        // Solicitudes (E3-H1): primero, porque apuntan al catálogo y a users.
        await admin
          .delete(requestLineRevisions)
          .where(inArray(requestLineRevisions.tenantId, tenantIds));
        await admin.delete(requestLines).where(inArray(requestLines.tenantId, tenantIds));
        await admin.delete(requests).where(inArray(requests.tenantId, tenantIds));
        await admin.delete(documentSequences).where(inArray(documentSequences.tenantId, tenantIds));
        // Políticas de aprobación (E4-H1): los pasos primero (FK a la política).
        await admin
          .delete(approvalPolicySteps)
          .where(inArray(approvalPolicySteps.tenantId, tenantIds));
        await admin.delete(approvalPolicies).where(inArray(approvalPolicies.tenantId, tenantIds));
        // Catálogo (E2-H1): sin FK entre ellas, solo hacia tenants y users.
        await admin.delete(importJobs).where(inArray(importJobs.tenantId, tenantIds));
        await admin.delete(products).where(inArray(products.tenantId, tenantIds));
        await admin.delete(equipment).where(inArray(equipment.tenantId, tenantIds));
        await admin.delete(costCenters).where(inArray(costCenters.tenantId, tenantIds));
        await admin.delete(warehouses).where(inArray(warehouses.tenantId, tenantIds));
        await admin.delete(auditEvents).where(inArray(auditEvents.tenantId, tenantIds));
        await admin.delete(invitations).where(inArray(invitations.tenantId, tenantIds));
        await admin.delete(memberships).where(inArray(memberships.tenantId, tenantIds));
        await admin.delete(subscriptions).where(inArray(subscriptions.tenantId, tenantIds));
        await admin.delete(tenantSettings).where(inArray(tenantSettings.tenantId, tenantIds));
      }
      if (userIds.length > 0) {
        await admin.delete(platformAdmins).where(inArray(platformAdmins.userId, userIds));
        await admin.delete(memberships).where(inArray(memberships.userId, userIds));
        await admin.delete(invitations).where(inArray(invitations.invitedBy, userIds));
        await admin.delete(files).where(inArray(files.createdBy, userIds));
        await admin.delete(auditEvents).where(inArray(auditEvents.actorUserId, userIds));
        await admin.delete(users).where(inArray(users.id, userIds));
      }
      if (tenantIds.length > 0) {
        await admin.delete(tenants).where(inArray(tenants.id, tenantIds));
      }
      tenantIds.length = 0;
      userIds.length = 0;
      userEmails.length = 0;
    },
  };
}

/** Mensaje de error de Postgres (Drizzle lo envuelve en `cause`). */
export function pgErrorMessage(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    if ('code' in current && 'message' in current && typeof current.message === 'string') {
      return current.message;
    }
    current = 'cause' in current ? current.cause : undefined;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Ejecuta fn y devuelve SQLSTATE y mensaje; falla si no lanza. */
export async function capturePgError(
  fn: () => Promise<unknown>,
): Promise<{ code: string | undefined; message: string }> {
  try {
    await fn();
  } catch (error) {
    return { code: pgErrorCode(error), message: pgErrorMessage(error) };
  }
  throw new Error('Se esperaba un error de Postgres y la consulta pasó.');
}
