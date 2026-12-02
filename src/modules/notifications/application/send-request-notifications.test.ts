// E5-H2 · sendRequestNotifications: canales, destinatarios, claves estables y fallos del envío.
import { describe, expect, it } from 'vitest';

import { makeCtx } from '@tests/support/ctx';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { NotFoundError } from '@/shared/errors';
import { MailSendError, type MailMessage } from '@/shared/ports/mailer';

import type { NotificationEvent } from '../domain/plan-notifications';

import type { NotificationContact, SendRequestNotificationsDeps } from './ports';
import { sendRequestNotifications } from './send-request-notifications';

const TENANT = '11111111-1111-4111-8111-111111111111';
const REQUEST = '22222222-2222-4222-8222-222222222222';
const REQUESTER = 'u-requester';
const ANA = 'u-ana';
const ROSA = 'u-rosa';
const ADMIN = 'u-admin';

const contact = (userId: string, fullName: string): NotificationContact => ({
  userId,
  email: `${userId}@genrent.pe`,
  fullName,
});

const CONTACTS = [
  contact(REQUESTER, 'Rosa Quispe'),
  contact(ANA, 'Ana Pérez'),
  contact(ROSA, 'Rosa Díaz'),
  contact(ADMIN, 'Admin'),
];

function event(
  id: string,
  type: string,
  extra: Partial<NotificationEvent> = {},
): NotificationEvent {
  return {
    id,
    type,
    stepId: null,
    actorUserId: null,
    comment: null,
    data: {},
    createdAt: new Date('2026-11-20T15:00:00.000Z'),
    ...extra,
  };
}

interface Options {
  channels?: string[];
  events?: NotificationEvent[];
  mailer?: (message: MailMessage) => Promise<{ messageId: string }>;
  inactive?: string[];
}

function setup(options: Options = {}) {
  const sent: MailMessage[] = [];
  const events = options.events ?? [];
  const deps: SendRequestNotificationsDeps = {
    channels: () => Promise.resolve(options.channels ?? ['email']),
    events: {
      eventsOf: (_tenantId, _requestId, ids) =>
        Promise.resolve(events.filter((e) => ids.includes(e.id))),
    },
    requests: {
      summaryOf: (_ctx, id) =>
        Promise.resolve({
          id,
          number: 'SOF-000007',
          requesterId: REQUESTER,
          requesterName: 'Rosa Quispe',
          costCenterLabel: 'CC-100',
          reason: 'Filtros',
          totalAmount: '500.00',
          currency: 'PEN',
          submittedAt: '2026-11-20T14:00:00.000Z',
        }),
    },
    contacts: {
      contactsOf: (_tenantId, ids) =>
        Promise.resolve(
          CONTACTS.filter((c) => ids.includes(c.userId) && !options.inactive?.includes(c.userId)),
        ),
      contactsWithPermission: () => Promise.resolve([contact(ADMIN, 'Admin')]),
    },
    names: () => Promise.resolve(new Map([[ANA, 'Ana Pérez']])),
    brand: {
      load: () =>
        Promise.resolve({ displayName: 'Genrent', primaryColor: '#C2410C', logoUrl: null }),
    },
    mailer: {
      send: (message) => {
        sent.push(message);
        return options.mailer ? options.mailer(message) : Promise.resolve({ messageId: 'm-1' });
      },
    },
    appUrl: 'https://app.linkus.pe',
    logger: new CapturingLogger(),
  };
  return { deps, sent };
}

const ctx = makeCtx({ tenantId: TENANT, userId: 'u-actor' });
const run = (eventIds: string[], deps: SendRequestNotificationsDeps) =>
  sendRequestNotifications(ctx, { requestId: REQUEST, eventIds }, deps);

const pending = event('ev-1', 'step_pending', {
  stepId: 's-1',
  data: { assigneeIds: [ANA, ROSA], stepName: 'Almacén' },
});

describe('sendRequestNotifications', () => {
  it('un correo por asignado, con el enlace absoluto y la clave de idempotencia', async () => {
    const { deps, sent } = setup({ events: [pending] });

    await expect(run(['ev-1'], deps)).resolves.toEqual({ sent: 2, skipped: 0 });

    expect(sent.map((m) => [m.to, m.idempotencyKey])).toEqual([
      [['u-ana@genrent.pe'], 'step_pending/s-1/u-ana'],
      [['u-rosa@genrent.pe'], 'step_pending/s-1/u-rosa'],
    ]);
    expect(sent[0]).toMatchObject({
      template: 'approvals.step_pending',
      tenantId: TENANT,
      data: { url: `https://app.linkus.pe/solicitudes/${REQUEST}`, number: 'SOF-000007' },
    });
  });

  it('un recordatorio sale como paso pendiente con su marca y una clave por día', async () => {
    const reminder = event('ev-rem', 'reminder_sent', {
      stepId: 's-1',
      createdAt: new Date('2026-11-21T10:00:03.000Z'),
      data: {
        recipientIds: [ANA],
        stepName: 'Almacén',
        stepKind: 'normal',
        pendingSince: '2026-11-20T14:00:00.000Z',
      },
    });
    const { deps, sent } = setup({ events: [reminder] });

    await expect(run(['ev-rem'], deps)).resolves.toEqual({ sent: 1, skipped: 0 });

    expect(sent[0]).toMatchObject({
      template: 'approvals.step_pending',
      idempotencyKey: 'reminder/s-1/u-ana/2026-11-21',
      data: {
        reminder: true,
        reconfirmation: false,
        stepName: 'Almacén',
        pendingSince: '2026-11-20T14:00:00.000Z',
      },
    });
  });

  it('sin el canal email no sale nada ni se leen los eventos', async () => {
    const { deps, sent } = setup({ events: [pending], channels: [] });

    await expect(run(['ev-1'], deps)).resolves.toEqual({ sent: 0, skipped: 0 });
    expect(sent).toEqual([]);
  });

  it('ids que no existen en este tenant o solicitud no mandan nada', async () => {
    const { deps, sent } = setup({ events: [pending] });

    await expect(run(['ev-ajeno'], deps)).resolves.toEqual({ sent: 0, skipped: 0 });
    expect(sent).toEqual([]);
  });

  it('un usuario inactivo no recibe', async () => {
    const { deps, sent } = setup({ events: [pending], inactive: [ROSA] });

    await run(['ev-1'], deps);

    expect(sent.map((m) => m.to[0])).toEqual(['u-ana@genrent.pe']);
  });

  it('sin asignados avisa a quien administra la política, con el enlace de la política', async () => {
    const { deps, sent } = setup({
      events: [event('ev-1', 'step_pending', { stepId: 's-1', data: { assigneeIds: [] } })],
    });

    await run(['ev-1'], deps);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      template: 'approvals.no_assignees',
      to: ['u-admin@genrent.pe'],
      data: { policyUrl: 'https://app.linkus.pe/configuracion/aprobaciones' },
    });
  });

  it('«aprobado» va al solicitante y nombra a quien firmó por última vez', async () => {
    const { deps, sent } = setup({
      events: [
        event('ev-1', 'step_approved', { actorUserId: ANA, comment: 'Todo bien', stepId: 's-2' }),
        event('ev-2', 'approved'),
      ],
    });

    await run(['ev-1', 'ev-2'], deps);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      template: 'requests.approved',
      to: ['u-requester@genrent.pe'],
      idempotencyKey: 'approved/ev-2/u-requester',
      data: { decidedByName: 'Ana Pérez', comment: 'Todo bien' },
    });
  });

  it('una corrección avisa a los firmantes y al solicitante, no a quien corrigió', async () => {
    const { deps, sent } = setup({
      events: [
        event('ev-1', 'line_corrected', {
          actorUserId: ANA,
          comment: 'Precio mal digitado',
          data: {
            lineNo: 2,
            changeType: 'update',
            previousTotal: '400.00',
            newTotal: '500.00',
            notifyUserIds: [REQUESTER, ROSA],
            reconfirmation: false,
          },
        }),
      ],
    });

    await run(['ev-1'], deps);

    expect(sent.map((m) => m.to[0])).toEqual(['u-requester@genrent.pe', 'u-rosa@genrent.pe']);
    expect(sent[0]).toMatchObject({
      template: 'requests.line_corrected',
      data: { lineNo: 2, reason: 'Precio mal digitado', correctedByName: 'Ana Pérez' },
    });
  });

  it('un fallo reintentable no frena los demás y se lanza al final; el reintento usa las mismas claves', async () => {
    const attempts: (string | undefined)[] = [];
    const first = setup({
      events: [pending],
      mailer: (message) => {
        attempts.push(message.idempotencyKey);
        return message.to[0] === 'u-ana@genrent.pe'
          ? Promise.reject(new MailSendError('down', { statusCode: 503 }))
          : Promise.resolve({ messageId: 'ok' });
      },
    });

    await expect(run(['ev-1'], first.deps)).rejects.toBeInstanceOf(MailSendError);
    expect(attempts).toEqual(['step_pending/s-1/u-ana', 'step_pending/s-1/u-rosa']);
    // El log lleva el nombre y el código del error, no el error completo.
    const failed = (first.deps.logger as CapturingLogger).entries.find(
      (entry) => entry.message === 'notification email failed, will retry',
    );
    expect(failed?.fields).toMatchObject({ errorName: 'MailSendError', statusCode: 503 });
    expect(failed?.fields).not.toHaveProperty('err');

    const retry = setup({
      events: [pending],
      mailer: (message) => {
        attempts.push(message.idempotencyKey);
        return Promise.resolve({ messageId: 'ok' });
      },
    });
    await run(['ev-1'], retry.deps);
    expect(attempts.slice(2)).toEqual(attempts.slice(0, 2));
  });

  it('un fallo no reintentable se omite y los demás salen', async () => {
    const { deps } = setup({
      events: [pending],
      mailer: (message) =>
        message.to[0] === 'u-ana@genrent.pe'
          ? Promise.reject(new MailSendError('invalid', { statusCode: 422 }))
          : Promise.resolve({ messageId: 'ok' }),
    });

    await expect(run(['ev-1'], deps)).resolves.toEqual({ sent: 1, skipped: 1 });
  });

  it('si el usuario ya no ve la solicitud, el error de dominio sale tal cual', async () => {
    const { deps } = setup({ events: [pending] });
    deps.requests.summaryOf = () => Promise.reject(new NotFoundError({ message: 'x' }));

    await expect(run(['ev-1'], deps)).rejects.toBeInstanceOf(NotFoundError);
  });
});
