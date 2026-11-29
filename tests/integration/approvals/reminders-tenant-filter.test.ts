// E5-H3 · Primera defensa: el repositorio de recordatorios filtra por tenantId por sí solo. Se crea
// con getDbAdmin() (rol dueño, sin RLS): si se quita un eq(tenantId), estas pruebas fallan.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { approvalInstances, tenants } from '@/db/schema';
import { createDrizzleReminderStore } from '@/modules/approvals/infrastructure/drizzle-reminder-store';
import { createReminderTenantLister } from '@/modules/approvals/infrastructure/drizzle-reminder-tenants';

import {
  seedApprovalWorld,
  sendRequest,
  storedSteps,
  type ApprovalWorld,
} from '../helpers/approvals-fixtures';
import { createIdentityFixtures } from '../helpers/identity-fixtures';

const fx = createIdentityFixtures();
let A: ApprovalWorld;
let B: ApprovalWorld;
let stepA = '';
let stepB = '';
let suspended: ApprovalWorld;
let cancelledRound: ApprovalWorld;
let idle: ApprovalWorld;

const OLDER_THAN = new Date('2999-01-01T00:00:00.000Z');
const CANDIDATES_QUERY = { now: OLDER_THAN, defaultHours: 24, olderThan: OLDER_THAN, limit: 500 };

beforeAll(async () => {
  A = await seedApprovalWorld(fx);
  B = await seedApprovalWorld(fx);
  stepA = (await storedSteps((await sendRequest(A.world)).id))[0]?.id ?? '';
  stepB = (await storedSteps((await sendRequest(B.world)).id))[0]?.id ?? '';

  // Tenant suspendido con un paso pendiente.
  suspended = await seedApprovalWorld(fx);
  await sendRequest(suspended.world);
  await getDbAdmin()
    .update(tenants)
    .set({ status: 'suspended' })
    .where(eq(tenants.id, suspended.world.tenantId));

  // Tenant activo cuya única instancia ya no está en curso.
  cancelledRound = await seedApprovalWorld(fx);
  const closed = await sendRequest(cancelledRound.world);
  await getDbAdmin()
    .update(approvalInstances)
    .set({ status: 'cancelled' })
    .where(eq(approvalInstances.requestId, closed.id));

  // Tenant activo sin ningún SOF enviado.
  idle = await seedApprovalWorld(fx);
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('el repositorio de recordatorios filtra por tenantId sin RLS', () => {
  it('candidates(A) devuelve sus pasos y los de nadie más', async () => {
    const store = createDrizzleReminderStore(getDbAdmin());

    const rows = await store.candidates(A.world.tenantId, CANDIDATES_QUERY);

    const ids = rows.map((row) => row.stepId);
    expect(ids).toContain(stepA);
    expect(ids).not.toContain(stepB);
    for (const row of rows) {
      for (const userId of row.recipientIds) {
        expect([A.ana.userId, A.rosa.userId, A.luis.userId]).toContain(userId);
      }
    }
  });

  it('el listado de tenants devuelve solo ids de tenants con pasos pendientes', async () => {
    const tenants = await createReminderTenantLister(getDbAdmin())(OLDER_THAN);

    expect(tenants).toContain(A.world.tenantId);
    expect(tenants).toContain(B.world.tenantId);
    expect(tenants.every((tenantId) => typeof tenantId === 'string')).toBe(true);
  });

  it('el listado de tenants omite los suspendidos, las instancias fuera de curso y los sin pasos', async () => {
    const tenantIds = await createReminderTenantLister(getDbAdmin())(OLDER_THAN);

    expect(tenantIds).toContain(A.world.tenantId);
    expect(tenantIds).not.toContain(suspended.world.tenantId);
    expect(tenantIds).not.toContain(cancelledRound.world.tenantId);
    expect(tenantIds).not.toContain(idle.world.tenantId);
  });
});
