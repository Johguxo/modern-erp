// E5-H3 · El filtro de vencimiento va en SQL, antes del `limit` (sin inanición), y coincide con la
// regla pura del dominio (`isReminderDue` + `reminderHoursOf`), que es la que manda. La conexión es
// la del dueño: la consulta filtra por tenantId por sí sola.
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { approvalEvents, approvalPolicies, approvalSteps } from '@/db/schema';
import { createDrizzleReminderStore } from '@/modules/approvals/infrastructure/drizzle-reminder-store';
import { hourSlot, isReminderDue, reminderHoursOf } from '@/modules/approvals/domain/reminders';

import { seedApprovalWorld, sendRequest, storedSteps } from '../helpers/approvals-fixtures';
import { createIdentityFixtures } from '../helpers/identity-fixtures';

const fx = createIdentityFixtures();
const HOUR_MS = 3_600_000;
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const OLDER_THAN = new Date(NOW.getTime() - HOUR_MS);

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

async function ageStep(requestId: string, hours: number): Promise<void> {
  await getDbAdmin()
    .update(approvalSteps)
    .set({ pendingSince: new Date(NOW.getTime() - hours * HOUR_MS) })
    .where(and(eq(approvalSteps.requestId, requestId), eq(approvalSteps.status, 'pending')));
}

/** Registra un `reminder_sent` anterior del paso con la franja dada (o sin `slot`, solo `created_at`). */
async function remindedAt(
  tenantId: string,
  requestId: string,
  slot: number | null,
): Promise<{ stepId: string }> {
  const [step] = await storedSteps(requestId);
  if (!step) throw new Error('el SOF no tiene pasos');
  await getDbAdmin()
    .insert(approvalEvents)
    .values({
      tenantId,
      requestId,
      instanceId: step.instanceId,
      stepId: step.id,
      type: 'reminder_sent',
      actorType: 'system',
      data: slot === null ? {} : { slot },
    });
  return { stepId: step.id };
}

describe('candidates · el filtro de vencimiento va antes del limit', () => {
  it('un paso nuevo vencido entra con limit 2 aunque haya pasos antiguos ya recordados', async () => {
    const world = await seedApprovalWorld(fx);
    const store = createDrizzleReminderStore(getDbAdmin());
    const tenantId = world.world.tenantId;

    // Tres pasos antiguos ya recordados en la franja actual: no vencen, pero van primero por fecha.
    const remindedSteps: string[] = [];
    for (const hours of [200, 190, 180]) {
      const request = await sendRequest(world.world);
      await ageStep(request.id, hours);
      remindedSteps.push((await remindedAt(tenantId, request.id, hourSlot(NOW))).stepId);
    }
    // Un paso nuevo, más reciente que los anteriores, que sí vence.
    const fresh = await sendRequest(world.world);
    await ageStep(fresh.id, 30);
    const [freshStep] = await storedSteps(fresh.id);

    const rows = await store.candidates(tenantId, {
      now: NOW,
      defaultHours: 24,
      olderThan: OLDER_THAN,
      limit: 2,
    });

    expect(rows.map((row) => row.stepId)).toEqual([freshStep?.id]);
    for (const stepId of remindedSteps) expect(rows.map((row) => row.stepId)).not.toContain(stepId);
  });
});

describe('candidates · coincide con el dominio (isReminderDue)', () => {
  const SETTINGS: unknown[] = [
    {},
    { reminder_hours: 48 },
    { reminder_hours: 1 },
    { reminder_hours: 720 },
    { reminder_hours: 721 },
    { reminder_hours: 0 },
    { reminder_hours: -5 },
    { reminder_hours: 1.5 },
    { reminder_hours: 48.0 },
    { reminder_hours: '72' },
    { reminder_hours: ' 12 ' },
    { reminder_hours: '0012' },
    { reminder_hours: '12.5' },
    { reminder_hours: '99999' },
    { reminder_hours: 'abc' },
    { reminder_hours: null },
    { reminder_hours: true },
    { reminder_hours: [48] },
  ];
  const AGES = [0.5, 1.5, 11, 13, 23, 24, 25, 47, 49, 71, 73, 800];

  it('sin recordatorio previo: horas de la política, valor por defecto y borde inclusivo', async () => {
    const world = await seedApprovalWorld(fx);
    const tenantId = world.world.tenantId;
    const store = createDrizzleReminderStore(getDbAdmin());
    const request = await sendRequest(world.world);

    for (const settings of SETTINGS) {
      await getDbAdmin()
        .update(approvalPolicies)
        .set({ settings })
        .where(eq(approvalPolicies.tenantId, tenantId));
      for (const hours of AGES) {
        await ageStep(request.id, hours);
        const rows = await store.candidates(tenantId, {
          now: NOW,
          defaultHours: 24,
          olderThan: OLDER_THAN,
          limit: 500,
        });
        const expected = isReminderDue({
          now: NOW,
          pendingSince: new Date(NOW.getTime() - hours * HOUR_MS),
          lastReminderAt: null,
          reminderHours: reminderHoursOf(settings, 24),
        });
        const listed = rows.some((row) => row.requestId === request.id);
        expect(listed, `settings=${JSON.stringify(settings)} edad=${hours} h`).toBe(expected);
      }
    }
  });

  it('con recordatorio previo: una franja por 24 h, con data.slot o con created_at de respaldo', async () => {
    const world = await seedApprovalWorld(fx);
    const tenantId = world.world.tenantId;
    const store = createDrizzleReminderStore(getDbAdmin());
    const nowSlot = hourSlot(NOW);

    const cases = [
      { label: 'slot hace 23 franjas', slot: nowSlot - 23 },
      { label: 'slot hace 24 franjas', slot: nowSlot - 24 },
      { label: 'slot hace 30 franjas', slot: nowSlot - 30 },
      { label: 'sin slot (created_at)', slot: null },
    ];
    for (const item of cases) {
      const request = await sendRequest(world.world);
      await ageStep(request.id, 100);
      await remindedAt(tenantId, request.id, item.slot);
      const [event] = await getDbAdmin()
        .select()
        .from(approvalEvents)
        .where(
          and(eq(approvalEvents.requestId, request.id), eq(approvalEvents.type, 'reminder_sent')),
        );
      const lastReminderAt =
        item.slot === null ? (event?.createdAt ?? NOW) : new Date(item.slot * HOUR_MS);

      // Se mira en dos instantes: ahora y 25 h después (el respaldo created_at cae en la franja real).
      for (const shift of [0, 25]) {
        const now = new Date(NOW.getTime() + shift * HOUR_MS);
        const rows = await store.candidates(tenantId, {
          now,
          defaultHours: 24,
          olderThan: new Date(now.getTime() - HOUR_MS),
          limit: 500,
        });
        const expected = isReminderDue({
          now,
          pendingSince: new Date(NOW.getTime() - 100 * HOUR_MS),
          lastReminderAt,
          reminderHours: 24,
        });
        expect(
          rows.some((row) => row.requestId === request.id),
          `${item.label}, +${shift} h`,
        ).toBe(expected);
      }
    }
  });
});
