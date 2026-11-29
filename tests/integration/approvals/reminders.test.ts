// E5-H3 · Recordatorios con la base real y el job `approvals.reminders`: umbral de horas, política,
// un recordatorio por franja de 24 h, regla `all`, canales, aislamiento entre tenants, lock por
// tenant, tenants que fallan o están en solo lectura, evento del sistema, línea de tiempo y correo
// con su clave. El reloj es fijo; `approval_events.created_at` usa clock_timestamp() (hora real),
// así que los saltos de tiempo son de 23 h y 25 h (nunca justo en el borde de una franja) y la
// antigüedad de los pasos se ajusta con SQL del dueño.
import { randomUUID } from 'node:crypto';

import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { readOnlyRequestsExtras } from '@/app/_lib/requests';
import { sendNotificationsDeps } from '@/composition/notifications';
import { createReminderNotifier } from '@/composition/reminders';
import { closeDatabases, getDbAdmin } from '@/db/admin';
import {
  approvalEvents,
  approvalPolicies,
  approvalSteps,
  memberships,
  tenantSettings,
} from '@/db/schema';
import { withSystemTenant } from '@/db/system';
import { withTenant } from '@/db/with-tenant';
import {
  createRecordRemindersDeps,
  createReminderTenantLister,
  createRemindersJobHandler,
} from '@/modules/approvals/worker';
import { createSendNotificationsJobHandler } from '@/modules/notifications';
import { createGetRequestDetailDeps, getRequestDetail } from '@/modules/requests';
import type { Ctx } from '@/shared/context';
import type { PublicFileStorage } from '@/shared/ports/file-storage';
import type { EnqueueOptions, JobPayload, JobQueue, QueueName } from '@/shared/ports/job-queue';
import type { MailMessage, Mailer } from '@/shared/ports/mailer';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';

import {
  decideAs,
  seedApprovalWorld,
  sendRequest,
  setPolicySteps,
  storedSteps,
} from '../helpers/approvals-fixtures';
import { createIdentityFixtures } from '../helpers/identity-fixtures';

const fx = createIdentityFixtures();
const HOUR_MS = 3_600_000;
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const APP_URL = 'https://app.linkus.test';

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

// ── Utilidades ───────────────────────────────────────────────────────────────────────────────

interface Enqueued {
  readonly name: QueueName;
  readonly payload: JobPayload;
  readonly options: EnqueueOptions | undefined;
}

function recordingQueue(): { queue: JobQueue; jobs: Enqueued[] } {
  const jobs: Enqueued[] = [];
  const queue: JobQueue = {
    enqueue: (name, payload, options) => {
      jobs.push({ name, payload, options });
      return Promise.resolve(randomUUID());
    },
  };
  return { queue, jobs };
}

interface RunOptions {
  readonly clock?: FixedClock;
  readonly readOnly?: readonly string[];
  readonly failFor?: readonly string[];
}

/** Corre el job como el worker, limitado a los tenants dados (la base puede tener otros). */
async function runReminders(tenantIds: readonly string[], options: RunOptions = {}) {
  const clock = options.clock ?? new FixedClock(NOW);
  const logger = new CapturingLogger();
  const { queue, jobs } = recordingQueue();
  const lister = createReminderTenantLister(getDbAdmin());
  const handler = createRemindersJobHandler({
    logger,
    clock,
    defaultHours: 24,
    listTenants: async (olderThan) =>
      (await lister(olderThan)).filter((tenantId) => tenantIds.includes(tenantId)),
    isReadOnly: (tenantId) => {
      if (options.failFor?.includes(tenantId)) return Promise.reject(new Error('plan unavailable'));
      return Promise.resolve(options.readOnly?.includes(tenantId) ?? false);
    },
    deps: (tx) => createRecordRemindersDeps(tx, { clock, logger }),
    notify: createReminderNotifier({ queue, logger }),
  });
  await handler({ id: randomUUID(), payload: { tenantId: null } });
  return { logger, jobs };
}

/** Un mundo con un SOF enviado, cuyo paso 1 (Almacén: Ana y Rosa) lleva `hours` esperando. */
async function worldWithPendingStep(hours: number | null = 25) {
  const world = await seedApprovalWorld(fx);
  const request = await sendRequest(world.world);
  if (hours !== null) await agePendingStep(request.id, hours);
  return { world, request };
}

/** Deja el paso pendiente de la solicitud esperando desde hace `hours` horas (respecto de NOW). */
async function agePendingStep(requestId: string, hours: number): Promise<void> {
  await getDbAdmin()
    .update(approvalSteps)
    .set({ pendingSince: new Date(NOW.getTime() - hours * HOUR_MS) })
    .where(and(eq(approvalSteps.requestId, requestId), eq(approvalSteps.status, 'pending')));
}

const remindersOf = (requestId: string) =>
  getDbAdmin()
    .select()
    .from(approvalEvents)
    .where(and(eq(approvalEvents.requestId, requestId), eq(approvalEvents.type, 'reminder_sent')))
    .orderBy(asc(approvalEvents.createdAt));

const recipientsOfEvent = (data: unknown): string[] =>
  ((data as { recipientIds?: string[] }).recipientIds ?? []).slice().sort();

const sorted = (ids: string[]) => ids.slice().sort();

const detailOf = (ctx: Ctx, id: string) =>
  withTenant(ctx, (tx) =>
    getRequestDetail(ctx, { id }, createGetRequestDetailDeps(tx, readOnlyRequestsExtras(tx))),
  );

// ── Umbral y política ────────────────────────────────────────────────────────────────────────

describe('approvals.reminders · cuándo sale el primero', () => {
  it.each([
    [23, 0],
    [24, 1],
    [25, 1],
  ])(
    'un paso pendiente hace %i h genera %i recordatorio(s) con el valor por defecto',
    async (hours, expected) => {
      const { world, request } = await worldWithPendingStep(hours);

      await runReminders([world.world.tenantId]);

      expect(await remindersOf(request.id)).toHaveLength(expected);
    },
  );

  it('la política de 48 h manda sobre el valor por defecto', async () => {
    const { world, request } = await worldWithPendingStep(25);
    await getDbAdmin()
      .update(approvalPolicies)
      .set({ settings: { reminder_hours: 48 } })
      .where(eq(approvalPolicies.tenantId, world.world.tenantId));

    await runReminders([world.world.tenantId]);
    expect(await remindersOf(request.id)).toHaveLength(0);

    await agePendingStep(request.id, 49);
    await runReminders([world.world.tenantId]);
    expect(await remindersOf(request.id)).toHaveLength(1);
  });

  it('un reminder_hours inválido vale como el valor por defecto', async () => {
    const { world, request } = await worldWithPendingStep(25);
    await getDbAdmin()
      .update(approvalPolicies)
      .set({ settings: { reminder_hours: 0 } })
      .where(eq(approvalPolicies.tenantId, world.world.tenantId));

    await runReminders([world.world.tenantId]);

    expect(await remindersOf(request.id)).toHaveLength(1);
  });
});

// ── Evento del sistema y encolado ────────────────────────────────────────────────────────────

describe('approvals.reminders · el evento y el correo encolado', () => {
  it('escribe un reminder_sent del sistema con su data y encola un correo por evento', async () => {
    const { world, request } = await worldWithPendingStep(25);
    const [step] = await storedSteps(request.id);

    const { jobs } = await runReminders([world.world.tenantId]);

    const [event, ...rest] = await remindersOf(request.id);
    expect(rest).toEqual([]);
    expect(event).toMatchObject({
      tenantId: world.world.tenantId,
      requestId: request.id,
      stepId: step?.id,
      instanceId: step?.instanceId,
      actorType: 'system',
      actorUserId: null,
      comment: null,
    });
    expect(event?.data).toMatchObject({
      stepName: 'Almacén',
      stepKind: 'normal',
      pendingSince: new Date(NOW.getTime() - 25 * HOUR_MS).toISOString(),
      reminderHours: 24,
      slot: Math.floor(NOW.getTime() / HOUR_MS),
    });
    expect(recipientsOfEvent(event?.data)).toEqual(sorted([world.ana.userId, world.rosa.userId]));

    expect(jobs).toHaveLength(1);
    const [job] = jobs;
    expect(job?.name).toBe('notifications.send-email');
    expect(job?.payload).toEqual({
      tenantId: world.world.tenantId,
      userId: (event?.data as { recipientIds: string[] }).recipientIds[0],
      requestId: request.id,
      eventIds: [event?.id],
    });
    expect(job?.options).toMatchObject({ singletonKey: `notify:${event?.id}` });
  });

  it('un paso ya decidido no recibe recordatorio; el siguiente paso, sí', async () => {
    const { world, request } = await worldWithPendingStep(null);
    const [first] = await storedSteps(request.id);
    const decided = await decideAs(world.ana, {
      id: request.id,
      version: request.version,
      stepId: first?.id ?? '',
      decision: 'approve',
    });
    expect(decided.status).toBe('in_approval');

    await runReminders([world.world.tenantId]);

    const reminders = await remindersOf(request.id);
    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.stepId).not.toBe(first?.id);
    expect(recipientsOfEvent(reminders[0]?.data)).toEqual([world.luis.userId]);
  });
});

// ── Máximo uno por franja de 24 h ────────────────────────────────────────────────────────────

describe('approvals.reminders · a lo más uno cada 24 h', () => {
  it('no repite en la misma hora ni antes de 24 franjas; sí a las 25 h', async () => {
    const { world, request } = await worldWithPendingStep(25);
    const tenantId = world.world.tenantId;

    await runReminders([tenantId]);
    await runReminders([tenantId]);
    expect(await remindersOf(request.id)).toHaveLength(1);

    await runReminders([tenantId], {
      clock: new FixedClock(new Date(NOW.getTime() + 23 * HOUR_MS)),
    });
    expect(await remindersOf(request.id)).toHaveLength(1);

    await runReminders([tenantId], {
      clock: new FixedClock(new Date(NOW.getTime() + 25 * HOUR_MS)),
    });
    expect(await remindersOf(request.id)).toHaveLength(2);
  });
});

// ── Regla all y asignados activos ────────────────────────────────────────────────────────────

describe('approvals.reminders · destinatarios', () => {
  it('con la regla all, solo los que faltan y siguen activos', async () => {
    const world = await seedApprovalWorld(fx);
    await setPolicySteps(world.world.tenantId, [
      {
        name: 'Firma conjunta',
        userIds: [world.ana.userId, world.rosa.userId, world.luis.userId],
        rule: 'all',
      },
    ]);
    const request = await sendRequest(world.world);
    const [step] = await storedSteps(request.id);
    await decideAs(world.ana, {
      id: request.id,
      version: request.version,
      stepId: step?.id ?? '',
      decision: 'approve',
    });
    await getDbAdmin()
      .update(memberships)
      .set({ status: 'disabled' })
      .where(
        and(
          eq(memberships.tenantId, world.world.tenantId),
          eq(memberships.userId, world.luis.userId),
        ),
      );
    await agePendingStep(request.id, 25);

    await runReminders([world.world.tenantId]);

    const [event] = await remindersOf(request.id);
    expect(recipientsOfEvent(event?.data)).toEqual([world.rosa.userId]);
  });

  it('un paso sin asignados activos no recibe recordatorio y queda un debug en el log', async () => {
    const { world, request } = await worldWithPendingStep(25);
    await getDbAdmin()
      .update(memberships)
      .set({ status: 'disabled' })
      .where(
        and(
          eq(memberships.tenantId, world.world.tenantId),
          eq(memberships.status, 'active'),
          sql`${memberships.userId} in (${world.ana.userId}, ${world.rosa.userId})`,
        ),
      );

    const { logger, jobs } = await runReminders([world.world.tenantId]);

    expect(await remindersOf(request.id)).toHaveLength(0);
    expect(jobs).toEqual([]);
    expect(logger.find('reminders skipped: steps without active assignees')?.level).toBe('debug');
  });
});

// ── Canales ──────────────────────────────────────────────────────────────────────────────────

describe('approvals.reminders · canal email', () => {
  it('sin email en notification_channels no se escribe el evento; al activarlo, sí', async () => {
    const { world, request } = await worldWithPendingStep(25);
    const tenantId = world.world.tenantId;
    await getDbAdmin()
      .update(tenantSettings)
      .set({ notificationChannels: sql`'{}'::text[]` })
      .where(eq(tenantSettings.tenantId, tenantId));

    const off = await runReminders([tenantId]);
    expect(await remindersOf(request.id)).toHaveLength(0);
    expect(off.jobs).toEqual([]);
    expect(off.logger.find('reminders skipped: email channel is off')).toBeDefined();

    await getDbAdmin()
      .update(tenantSettings)
      .set({ notificationChannels: sql`array['email']::text[]` })
      .where(eq(tenantSettings.tenantId, tenantId));
    await runReminders([tenantId]);
    expect(await remindersOf(request.id)).toHaveLength(1);
  });
});

// ── Aislamiento entre tenants, lock y fallos ─────────────────────────────────────────────────

describe('approvals.reminders · varios tenants', () => {
  it('A/B: cada tenant recibe solo sus eventos y sus destinatarios', async () => {
    const a = await worldWithPendingStep(25);
    const b = await worldWithPendingStep(25);

    const { jobs } = await runReminders([a.world.world.tenantId, b.world.world.tenantId]);

    const [eventA] = await remindersOf(a.request.id);
    const [eventB] = await remindersOf(b.request.id);
    expect(eventA?.tenantId).toBe(a.world.world.tenantId);
    expect(eventB?.tenantId).toBe(b.world.world.tenantId);
    expect(recipientsOfEvent(eventA?.data)).toEqual(
      sorted([a.world.ana.userId, a.world.rosa.userId]),
    );
    expect(recipientsOfEvent(eventB?.data)).toEqual(
      sorted([b.world.ana.userId, b.world.rosa.userId]),
    );
    expect(jobs.map((job) => job.payload.tenantId).sort()).toEqual(
      sorted([a.world.world.tenantId, b.world.world.tenantId]),
    );
  });

  it('un tenant fuera de la lista no se toca', async () => {
    const a = await worldWithPendingStep(25);
    const b = await worldWithPendingStep(25);

    await runReminders([a.world.world.tenantId]);

    expect(await remindersOf(a.request.id)).toHaveLength(1);
    expect(await remindersOf(b.request.id)).toHaveLength(0);
  });

  it('con el lock del tenant tomado por otra transacción, esta corrida no escribe', async () => {
    const { world, request } = await worldWithPendingStep(25);
    const tenantId = world.world.tenantId;

    const { logger } = await withSystemTenant({ tenantId }, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('approvals.reminders:' || ${tenantId}::text))`,
      );
      return runReminders([tenantId]);
    });

    expect(await remindersOf(request.id)).toHaveLength(0);
    expect(logger.find('reminders skipped: another run holds the tenant lock')).toBeDefined();

    // Liberado el lock, la siguiente corrida sí escribe.
    await runReminders([tenantId]);
    expect(await remindersOf(request.id)).toHaveLength(1);
  });

  it('si un tenant falla, el siguiente se procesa y el job no relanza', async () => {
    const a = await worldWithPendingStep(25);
    const b = await worldWithPendingStep(25);

    const { logger } = await runReminders([a.world.world.tenantId, b.world.world.tenantId], {
      failFor: [a.world.world.tenantId],
    });

    expect(await remindersOf(a.request.id)).toHaveLength(0);
    expect(await remindersOf(b.request.id)).toHaveLength(1);
    const failure = logger.entries.find((entry) => entry.level === 'error');
    expect(failure?.fields).toMatchObject({ tenantId: a.world.world.tenantId });
    expect(logger.find('reminders job finished')?.fields).toMatchObject({ failed: 1 });
  });

  it('un tenant en solo lectura se omite', async () => {
    const { world, request } = await worldWithPendingStep(25);

    await runReminders([world.world.tenantId], { readOnly: [world.world.tenantId] });

    expect(await remindersOf(request.id)).toHaveLength(0);
  });
});

// ── Línea de tiempo y correo ─────────────────────────────────────────────────────────────────

describe('approvals.reminders · línea de tiempo y correo', () => {
  it('el recordatorio aparece en la línea de tiempo del SOF y sale un correo por asignado con su clave', async () => {
    const { world, request } = await worldWithPendingStep(25);
    const { jobs } = await runReminders([world.world.tenantId]);

    const detail = await detailOf(world.world.ctx, request.id);
    const item = detail.timeline.find((entry) => entry.kind === 'reminder_sent');
    expect(item).toMatchObject({ state: 'done', stepName: 'Almacén', actorName: null });

    const sent: MailMessage[] = [];
    const mailer: Mailer = {
      send: (message) => {
        sent.push(message);
        return Promise.resolve({ messageId: randomUUID() });
      },
    };
    const logger = new CapturingLogger();
    const handler = createSendNotificationsJobHandler({
      logger,
      deps: (tx) =>
        sendNotificationsDeps(
          tx,
          { clock: new FixedClock(NOW), logger },
          {
            mailer,
            appUrl: APP_URL,
            brandStorage: {
              publicUrl: () => 'https://public.test/logo',
            } as unknown as PublicFileStorage,
          },
        ),
    });
    await handler({ id: randomUUID(), payload: jobs[0]?.payload as JobPayload });

    const [event] = await remindersOf(request.id);
    const [step] = await storedSteps(request.id);
    const day = event?.createdAt.toISOString().slice(0, 10);
    expect(sent.map((message) => message.idempotencyKey).sort()).toEqual(
      sorted([
        `reminder/${step?.id}/${world.ana.userId}/${day}`,
        `reminder/${step?.id}/${world.rosa.userId}/${day}`,
      ]),
    );
    for (const message of sent) {
      expect(message).toMatchObject({
        template: 'approvals.step_pending',
        data: {
          reminder: true,
          stepName: 'Almacén',
          pendingSince: new Date(NOW.getTime() - 25 * HOUR_MS).toISOString(),
          url: `${APP_URL}/solicitudes/${request.id}`,
        },
      });
    }
  });
});
