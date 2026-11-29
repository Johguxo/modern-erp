// E5-H2 · Avisos de aprobación con la base real y el motor de aprobaciones: el job
// `notifications.send-email` envía solo a miembros activos del tenant, con el enlace correcto y
// una clave de idempotencia estable. El correo es un mailer falso: lo que sale se lee de ahí.
import { randomUUID } from 'node:crypto';

import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sendNotificationsDeps } from '@/composition/notifications';
import { closeDatabases, getDbAdmin } from '@/db/admin';
import { memberships, tenantSettings, users } from '@/db/schema';
import { createSendNotificationsJobHandler } from '@/modules/notifications';
import { correctLine, createDraft, decideRequest, submitRequest } from '@/modules/requests';
import type { PublicFileStorage } from '@/shared/ports/file-storage';
import { MailSendError, type MailMessage, type Mailer } from '@/shared/ports/mailer';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';

import {
  APPROVER_PERMISSIONS,
  seedApprovalWorld,
  setPolicySteps,
  storedSteps,
  type PolicyStepInput,
  type ApprovalWorld,
} from '../helpers/approvals-fixtures';
import { createIdentityFixtures } from '../helpers/identity-fixtures';
import { addMember, draftInput, runRequests, type Member } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
const logger = new CapturingLogger();
const clock = new FixedClock(new Date('2026-11-26T15:00:00.000Z'));
const APP_URL = 'https://app.linkus.test';

let W: ApprovalWorld;
let B: ApprovalWorld;

beforeAll(async () => {
  W = await seedApprovalWorld(fx);
  B = await seedApprovalWorld(fx);
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

// ── Utilidades ───────────────────────────────────────────────────────────────────────────────

interface Notified {
  requestId: string;
  eventIds: readonly string[];
}

/** Lo que la acción le pidió al RequestNotifier: la cola real solo lleva estos ids. */
function recordingNotifier(into: Notified[]) {
  return {
    notify: (_ctx: unknown, input: Notified) => {
      into.push({ requestId: input.requestId, eventIds: [...input.eventIds] });
    },
  };
}

/** Envía un SOF del solicitante del mundo y devuelve su id y los eventos que pidió avisar. */
async function submit(world: ApprovalWorld) {
  const notified: Notified[] = [];
  const draft = await runRequests(world.world.ctx, (deps) =>
    createDraft(world.world.ctx, draftInput(world.world), deps),
  );
  const sent = await runRequests(
    world.world.ctx,
    (deps) => submitRequest(world.world.ctx, { id: draft.id, version: draft.version }, deps),
    { notifier: recordingNotifier(notified) },
  );
  return { request: sent, notified: notified[0] as Notified };
}

async function decide(
  member: Member,
  request: { id: string; version: number },
  decision: 'approve' | 'reject' | 'request_changes' = 'approve',
  comment?: string,
) {
  const notified: Notified[] = [];
  const steps = await storedSteps(request.id);
  const step = steps.find((s) => s.status === 'pending');
  if (!step) throw new Error('sin paso pendiente');
  const decided = await runRequests(
    member.ctx,
    (deps) =>
      decideRequest(
        member.ctx,
        { id: request.id, version: request.version, stepId: step.id, decision, comment },
        deps,
      ),
    { notifier: recordingNotifier(notified) },
  );
  return { decided, notified: notified[0] as Notified };
}

/** Corrige la cantidad de la primera línea (sube el total) y devuelve lo que pidió avisar. */
async function correct(
  member: Member,
  request: {
    id: string;
    version: number;
    lines: readonly {
      id: string;
      productId: string;
      unitPrice: string;
      equipmentId: string | null;
      notes: string | null;
    }[];
  },
) {
  const line = request.lines[0];
  if (!line) throw new Error('sin líneas');
  const notified: Notified[] = [];
  const corrected = await runRequests(
    member.ctx,
    (deps) =>
      correctLine(
        member.ctx,
        {
          id: request.id,
          version: request.version,
          reason: 'Cantidad mal pedida',
          change: {
            type: 'update',
            lineId: line.id,
            productId: line.productId,
            quantity: '9.000',
            unitPrice: line.unitPrice,
            equipmentId: line.equipmentId,
            notes: line.notes,
          },
        },
        deps,
      ),
    { notifier: recordingNotifier(notified) },
  );
  return { corrected, notified: notified[0] as Notified };
}

/** Mundo con una política de pasos fijos y un corrector con permiso para corregir líneas. */
async function correctionWorld(
  stepsOf: (director: Member | null) => PolicyStepInput[],
  withDirector = false,
) {
  const world = await seedApprovalWorld(fx);
  const carla = await addMember(fx, world.world, {
    fullName: 'Carla Corrección',
    permissions: ['requests.correct_line', 'requests.read_all'],
    // El job reconstruye los permisos desde el rol: admin ve la solicitud sin ser aprobador de pasos.
    roles: ['admin'],
  });
  const director = withDirector
    ? await addMember(fx, world.world, {
        fullName: 'Diego Dirección',
        permissions: APPROVER_PERMISSIONS,
        roles: ['admin'],
      })
    : null;
  await setPolicySteps(world.world.tenantId, stepsOf(director));
  return { world, carla, director };
}

/** Mailer falso: guarda lo enviado y puede fallar para algunos destinatarios. */
function fakeMailer(failFor: (message: MailMessage) => Error | null = () => null) {
  const sent: MailMessage[] = [];
  const attempts: (string | undefined)[] = [];
  const mailer: Mailer = {
    send: (message) => {
      attempts.push(message.idempotencyKey);
      const failure = failFor(message);
      if (failure) return Promise.reject(failure);
      sent.push(message);
      return Promise.resolve({ messageId: randomUUID() });
    },
  };
  return { mailer, sent, attempts };
}

const brandStorage = {
  publicUrl: ({ tenantId, key }) => `https://public.test/${tenantId}/${key}`,
} as PublicFileStorage;

/** Corre el job como lo haría el worker. */
function runJob(
  world: ApprovalWorld,
  actor: Member | { userId: string },
  notified: Notified,
  mailer: Mailer,
  payload: Record<string, unknown> = {},
) {
  const handler = createSendNotificationsJobHandler({
    logger,
    deps: (tx) =>
      sendNotificationsDeps(tx, { clock, logger }, { mailer, appUrl: APP_URL, brandStorage }),
  });
  return handler({
    id: randomUUID(),
    payload: {
      tenantId: world.world.tenantId,
      userId: actor.userId,
      requestId: notified.requestId,
      eventIds: [...notified.eventIds],
      ...payload,
    },
  });
}

async function emailsOf(userIds: readonly string[]): Promise<string[]> {
  const rows = await getDbAdmin()
    .select({ email: users.email })
    .from(users)
    .where(inArray(users.id, [...userIds]));
  return rows.map((row) => row.email).sort();
}

const recipients = (sent: readonly MailMessage[]) => sent.flatMap((m) => m.to).sort();

// ── Pruebas ──────────────────────────────────────────────────────────────────────────────────

describe('notifications.send-email · avisos de aprobación', () => {
  it('al enviar, solo reciben los asignados del paso (miembros del tenant), con el enlace al SOF', async () => {
    const { request, notified } = await submit(W);
    const { mailer, sent } = fakeMailer();

    await runJob(W, W.world, notified, mailer);

    expect(recipients(sent)).toEqual(await emailsOf([W.ana.userId, W.rosa.userId]));
    for (const message of sent) {
      expect(message.template).toBe('approvals.step_pending');
      expect(message.tenantId).toBe(W.world.tenantId);
      expect(message).toMatchObject({
        data: { url: `${APP_URL}/solicitudes/${request.id}`, number: request.number },
      });
    }
  });

  it('al aprobar el último paso, el solicitante recibe «aprobado» y el siguiente aprobador, el aviso del paso', async () => {
    const { request, notified: sentEvents } = await submit(W);
    const first = await decide(W.ana, request);
    const second = await decide(W.luis, first.decided);
    expect(second.decided.status).toBe('approved');
    expect(sentEvents.eventIds.length).toBeGreaterThan(0);

    const advance = fakeMailer();
    await runJob(W, W.ana, first.notified, advance.mailer);
    expect(recipients(advance.sent)).toEqual(await emailsOf([W.luis.userId]));
    expect(advance.sent[0]?.template).toBe('approvals.step_pending');

    const approved = fakeMailer();
    await runJob(W, W.luis, second.notified, approved.mailer);
    expect(recipients(approved.sent)).toEqual(await emailsOf([W.world.userId]));
    expect(approved.sent[0]?.template).toBe('requests.approved');
    expect(approved.sent[0]).toMatchObject({ data: { decidedByName: 'Luis Gerencia' } });
  });

  it('rechazar avisa al solicitante con el comentario', async () => {
    const { request } = await submit(W);
    const { notified } = await decide(W.ana, request, 'reject', 'Falta presupuesto');
    const { mailer, sent } = fakeMailer();

    await runJob(W, W.ana, notified, mailer);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.template).toBe('requests.rejected');
    expect(sent[0]).toMatchObject({ data: { comment: 'Falta presupuesto' } });
  });

  it('un paso sin asignados avisa solo a quien tiene approval_policies.manage (por permiso, no por rol)', async () => {
    const world = await seedApprovalWorld(fx);
    const admin = await addMember(fx, world.world, {
      fullName: 'Admin Política',
      roles: ['admin'],
    });
    await setPolicySteps(world.world.tenantId, [{ name: 'Gerencia', userIds: [] }]);
    const { notified } = await submit(world);
    const { mailer, sent } = fakeMailer();

    await runJob(world, world.world, notified, mailer);

    expect(recipients(sent)).toEqual(await emailsOf([admin.userId]));
    expect(sent[0]).toMatchObject({
      template: 'approvals.no_assignees',
      data: { policyUrl: `${APP_URL}/configuracion/aprobaciones` },
    });
  });

  it('A/B: un payload con los ids de eventos de B (o de otra solicitud) no envía nada', async () => {
    const a = await submit(W);
    const b = await submit(B);
    const { mailer, sent } = fakeMailer();

    // Contexto de A con los eventos y la solicitud de B.
    await runJob(W, W.world, b.notified, mailer);
    // Contexto de B con los eventos de A.
    await runJob(B, B.world, a.notified, mailer);
    // Contexto de A, su solicitud, pero eventos de B.
    await runJob(W, W.world, { requestId: a.request.id, eventIds: b.notified.eventIds }, mailer);

    expect(sent).toEqual([]);
  });

  it('un usuario inactivo no recibe el aviso', async () => {
    const world = await seedApprovalWorld(fx);
    const { notified } = await submit(world);
    await getDbAdmin()
      .update(memberships)
      .set({ status: 'disabled' })
      .where(
        and(
          eq(memberships.tenantId, world.world.tenantId),
          eq(memberships.userId, world.ana.userId),
        ),
      );
    const { mailer, sent } = fakeMailer();

    await runJob(world, world.world, notified, mailer);

    expect(recipients(sent)).toEqual(await emailsOf([world.rosa.userId]));
  });

  it("con notification_channels en '{}' no sale nada", async () => {
    const world = await seedApprovalWorld(fx);
    const { notified } = await submit(world);
    await getDbAdmin()
      .update(tenantSettings)
      .set({ notificationChannels: sql`'{}'::text[]` })
      .where(eq(tenantSettings.tenantId, world.world.tenantId));
    const { mailer, sent } = fakeMailer();

    await runJob(world, world.world, notified, mailer);

    expect(sent).toEqual([]);
  });

  it('en un reintento las claves de idempotencia son las mismas', async () => {
    const { notified } = await submit(W);
    const failing = fakeMailer(() => new MailSendError('down', { statusCode: 503 }));

    await expect(runJob(W, W.world, notified, failing.mailer)).rejects.toBeInstanceOf(
      MailSendError,
    );
    const retry = fakeMailer();
    await runJob(W, W.world, notified, retry.mailer);

    expect(failing.attempts.length).toBeGreaterThan(0);
    expect([...retry.attempts].sort()).toEqual([...failing.attempts].sort());
    for (const key of retry.attempts)
      expect(key).toMatch(/^step_pending\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  });

  it('pedir cambios avisa al solicitante, con el comentario', async () => {
    const world = await seedApprovalWorld(fx);
    const { request } = await submit(world);
    const { notified } = await decide(world.ana, request, 'request_changes', 'Ajusta cantidades');
    const { mailer, sent } = fakeMailer();

    await runJob(world, world.ana, notified, mailer);

    expect(recipients(sent)).toEqual(await emailsOf([world.world.userId]));
    expect(sent[0]).toMatchObject({
      template: 'requests.changes_requested',
      data: { comment: 'Ajusta cantidades', decidedByName: 'Ana Almacén' },
    });
  });

  it('un usuario con users.status inactivo no recibe, aunque su membresía siga activa', async () => {
    const world = await seedApprovalWorld(fx);
    const { notified } = await submit(world);
    await getDbAdmin()
      .update(users)
      .set({ status: 'disabled' })
      .where(eq(users.id, world.ana.userId));
    const { mailer, sent } = fakeMailer();

    await runJob(world, world.world, notified, mailer);

    expect(recipients(sent)).toEqual(await emailsOf([world.rosa.userId]));
  });

  it('un paso sin asignados no avisa a un admin con el usuario inactivo', async () => {
    const world = await seedApprovalWorld(fx);
    const admin = await addMember(fx, world.world, { fullName: 'Admin Baja', roles: ['admin'] });
    await getDbAdmin().update(users).set({ status: 'disabled' }).where(eq(users.id, admin.userId));
    await setPolicySteps(world.world.tenantId, [{ name: 'Gerencia', userIds: [] }]);
    const { notified } = await submit(world);
    const { mailer, sent } = fakeMailer();

    await runJob(world, world.world, notified, mailer);

    expect(sent).toEqual([]);
  });

  it("con notification_channels solo en '{whatsapp}' (sin email) no sale nada", async () => {
    const world = await seedApprovalWorld(fx);
    const { notified } = await submit(world);
    await getDbAdmin()
      .update(tenantSettings)
      .set({ notificationChannels: sql`'{whatsapp}'::text[]` })
      .where(eq(tenantSettings.tenantId, world.world.tenantId));
    const { mailer, sent } = fakeMailer();

    await runJob(world, world.world, notified, mailer);

    expect(sent).toEqual([]);
  });
});

describe('notifications.send-email · corrección de una línea y reconfirmación', () => {
  const STANDARD = [
    { name: 'Almacén', role: 'warehouse' as const },
    { name: 'Gerencia local', role: 'approver' as const },
  ];

  it('corregir una ronda aprobada: informativo a notifyUserIds (no a quien corrigió) y reconfirmación al aprobador', async () => {
    const { world, carla } = await correctionWorld(() => STANDARD);
    const { request } = await submit(world);
    const first = await decide(world.ana, request);
    const approved = await decide(world.luis, first.decided);

    const { corrected, notified } = await correct(carla, approved.decided);
    expect(corrected.reconfirmation).toBe(true);
    const { mailer, sent } = fakeMailer();
    await runJob(world, carla, notified, mailer);

    const informative = sent.filter((m) => m.template === 'requests.line_corrected');
    expect(recipients(informative)).toEqual(
      await emailsOf([world.world.userId, world.ana.userId, world.luis.userId]),
    );
    expect(recipients(sent)).not.toContain((await emailsOf([carla.userId]))[0]);
    expect(informative[0]).toMatchObject({
      data: { lineNo: 1, reason: 'Cantidad mal pedida', correctedByName: 'Carla Corrección' },
    });

    // Quien reconfirma recibe además el informativo: no se le quita.
    const reconfirmation = sent.filter((m) => m.template === 'approvals.step_pending');
    expect(recipients(reconfirmation)).toEqual(await emailsOf([world.luis.userId]));
    expect(reconfirmation[0]).toMatchObject({
      data: { reconfirmation: true, stepName: 'Reconfirmación' },
    });
    expect(sent).toHaveLength(informative.length + reconfirmation.length);
  });

  it('la reconfirmación que se activa después, al decidir otro paso, también sale como reconfirmación', async () => {
    const { world, carla, director } = await correctionWorld(
      (dir) => [...STANDARD, { name: 'Dirección', userIds: [dir?.userId ?? ''] }],
      true,
    );
    if (!director) throw new Error('sin director');
    const { request } = await submit(world);
    const first = await decide(world.ana, request);
    const second = await decide(world.luis, first.decided);

    // Con «Dirección» aún pendiente, la reconfirmación queda en espera: solo sale el informativo.
    const { corrected, notified: correction } = await correct(carla, second.decided);
    expect(corrected.reconfirmation).toBe(true);
    const early = fakeMailer();
    await runJob(world, carla, correction, early.mailer);
    expect(early.sent.length).toBeGreaterThan(0);
    expect(new Set(early.sent.map((m) => m.template))).toEqual(
      new Set(['requests.line_corrected']),
    );

    const afterDirector = await decide(director, { id: request.id, version: corrected.version });
    const late = fakeMailer();
    await runJob(world, director, afterDirector.notified, late.mailer);

    expect(late.sent).toHaveLength(1);
    expect(recipients(late.sent)).toEqual(await emailsOf([world.luis.userId]));
    expect(late.sent[0]).toMatchObject({
      template: 'approvals.step_pending',
      data: { reconfirmation: true, stepName: 'Reconfirmación' },
    });
  });
});
