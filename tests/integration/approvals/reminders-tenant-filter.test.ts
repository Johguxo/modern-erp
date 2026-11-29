// E5-H3 · Primera defensa: el repositorio de recordatorios filtra por tenantId por sí solo. Se crea
// con getDbAdmin() (rol dueño, sin RLS): si se quita un eq(tenantId), estas pruebas fallan.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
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

const OLDER_THAN = new Date('2999-01-01T00:00:00.000Z');

beforeAll(async () => {
  A = await seedApprovalWorld(fx);
  B = await seedApprovalWorld(fx);
  stepA = (await storedSteps((await sendRequest(A.world)).id))[0]?.id ?? '';
  stepB = (await storedSteps((await sendRequest(B.world)).id))[0]?.id ?? '';
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('el repositorio de recordatorios filtra por tenantId sin RLS', () => {
  it('candidates(A) devuelve sus pasos y los de nadie más', async () => {
    const store = createDrizzleReminderStore(getDbAdmin());

    const rows = await store.candidates(A.world.tenantId, { olderThan: OLDER_THAN, limit: 500 });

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
});
