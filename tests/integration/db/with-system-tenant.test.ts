// E5-H3 · withSystemTenant (ADR-011): app_user con solo app.tenant_id fijado. RLS limita lectura y
// escritura a ese tenant, app.user_id queda vacío y approval_events acepta eventos del sistema.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases } from '@/db/admin';
import { approvalSteps, approvalEvents } from '@/db/schema';
import { withSystemTenant } from '@/db/with-tenant';
import { sql } from 'drizzle-orm';

import {
  seedApprovalWorld,
  sendRequest,
  storedEvents,
  storedSteps,
  type ApprovalWorld,
} from '../helpers/approvals-fixtures';
import { capturePgError, createIdentityFixtures } from '../helpers/identity-fixtures';

const fx = createIdentityFixtures();
let A: ApprovalWorld;
let B: ApprovalWorld;
let requestA = '';
let requestB = '';

beforeAll(async () => {
  A = await seedApprovalWorld(fx);
  B = await seedApprovalWorld(fx);
  requestA = (await sendRequest(A.world)).id;
  requestB = (await sendRequest(B.world)).id;
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('withSystemTenant', () => {
  it('fija solo el tenant: app.current_user_id() es null', async () => {
    const [row] = await withSystemTenant({ tenantId: A.world.tenantId }, (tx) =>
      tx.execute<{ user_id: string | null; tenant_id: string | null }>(
        sql`select app.current_user_id() as user_id, app.current_tenant_id() as tenant_id`,
      ),
    );
    expect(row).toEqual({ user_id: null, tenant_id: A.world.tenantId });
  });

  it('lee solo filas del tenant fijado', async () => {
    const steps = await withSystemTenant({ tenantId: A.world.tenantId }, (tx) =>
      tx.select({ id: approvalSteps.id, tenantId: approvalSteps.tenantId }).from(approvalSteps),
    );
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((step) => step.tenantId === A.world.tenantId)).toBe(true);
    const stepsB = await storedSteps(requestB);
    expect(steps.map((step) => step.id)).not.toContain(stepsB[0]?.id);
  });

  it('acepta un approval_event con actor_type system en su tenant', async () => {
    const [step] = await storedSteps(requestA);
    await withSystemTenant({ tenantId: A.world.tenantId }, (tx) =>
      tx.insert(approvalEvents).values({
        tenantId: A.world.tenantId,
        requestId: requestA,
        instanceId: step?.instanceId ?? null,
        stepId: step?.id ?? null,
        type: 'reminder_sent',
        actorType: 'system',
        actorUserId: null,
        data: {},
      }),
    );
    const events = await storedEvents(requestA);
    const reminder = events.find((event) => event.type === 'reminder_sent');
    expect(reminder?.actorType).toBe('system');
    expect(reminder?.actorUserId).toBeNull();
  });

  it('niega escribir en otro tenant (42501)', async () => {
    const error = await capturePgError(() =>
      withSystemTenant({ tenantId: A.world.tenantId }, (tx) =>
        tx.insert(approvalEvents).values({
          tenantId: B.world.tenantId,
          requestId: requestB,
          type: 'reminder_sent',
          actorType: 'system',
          data: {},
        }),
      ),
    );
    expect(error.code).toBe('42501');
  });

  it('no encuentra por id una fila de B', async () => {
    const [stepB] = await storedSteps(requestB);
    const rows = await withSystemTenant({ tenantId: A.world.tenantId }, (tx) =>
      tx
        .select({ id: approvalSteps.id })
        .from(approvalSteps)
        .where(eq(approvalSteps.id, stepB?.id ?? '')),
    );
    expect(rows).toEqual([]);
  });

  it('rechaza un tenantId que no es UUID antes de tocar la base', async () => {
    await expect(
      withSystemTenant({ tenantId: "x' or 1=1 --" }, () => Promise.resolve(1)),
    ).rejects.toThrow(/tenantId/);
  });
});
