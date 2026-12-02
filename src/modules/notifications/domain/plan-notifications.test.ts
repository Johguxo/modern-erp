// E5-H2 · Qué correo sale por cada evento y a quién (plan «Qué sale y a quién»).
import { describe, expect, it } from 'vitest';

import {
  mailKey,
  planNotifications,
  recipientsOf,
  type NotificationEvent,
} from './plan-notifications';

const REQUESTER = 'u-requester';
const ANA = 'u-ana';
const ROSA = 'u-rosa';
const LUIS = 'u-luis';

let seq = 0;
function event(
  type: string,
  overrides: Partial<Omit<NotificationEvent, 'type'>> = {},
): NotificationEvent {
  seq += 1;
  return {
    id: `ev-${seq}`,
    type,
    stepId: null,
    actorUserId: null,
    comment: null,
    data: {},
    createdAt: new Date(`2026-11-20T10:00:0${seq % 10}.000Z`),
    ...overrides,
  };
}

const plan = (events: NotificationEvent[]) => planNotifications({ events, requesterId: REQUESTER });

describe('planNotifications', () => {
  it('step_pending con asignados avisa a los asignados', () => {
    const [notice, ...rest] = plan([
      event('step_pending', {
        stepId: 's-1',
        data: { assigneeIds: [ANA, ROSA], noAssignees: false, stepName: 'Almacén' },
      }),
    ]);

    expect(rest).toEqual([]);
    expect(notice).toMatchObject({
      kind: 'step_pending',
      scopeId: 's-1',
      reconfirmation: false,
      audience: { type: 'users', userIds: [ANA, ROSA] },
    });
  });

  it('step_pending sin asignados avisa a quien administra la política', () => {
    const [notice] = plan([
      event('step_pending', { stepId: 's-1', data: { assigneeIds: [], noAssignees: true } }),
    ]);

    expect(notice).toMatchObject({
      kind: 'no_assignees',
      audience: { type: 'permission', permission: 'approval_policies.manage' },
    });
  });

  it('el paso creado con una reconfirmación se marca como tal', () => {
    const notices = plan([
      event('line_corrected', { actorUserId: LUIS, data: { notifyUserIds: [REQUESTER] } }),
      event('reconfirmation_requested', { stepId: 's-9' }),
      event('step_pending', { stepId: 's-9', data: { assigneeIds: [ANA], stepName: 'Gerencia' } }),
    ]);

    expect(notices.map((n) => [n.kind, n.reconfirmation])).toEqual([
      ['line_corrected', false],
      ['step_pending', true],
    ]);
  });

  it('un paso con stepKind reconfirmation lo es (se activa tras otro paso)', () => {
    const [notice] = plan([
      event('step_pending', {
        stepId: 's-9',
        data: { assigneeIds: [ANA], stepName: 'Gerencia', stepKind: 'reconfirmation' },
      }),
    ]);

    expect(notice?.reconfirmation).toBe(true);
  });

  it('un paso normal llamado «Reconfirmación» no es una reconfirmación', () => {
    const [notice] = plan([
      event('step_pending', {
        stepId: 's-9',
        data: { assigneeIds: [ANA], stepName: 'Reconfirmación', stepKind: 'normal' },
      }),
    ]);

    expect(notice?.reconfirmation).toBe(false);
  });

  it('sin stepKind (evento viejo) el nombre «Reconfirmación» sirve de respaldo', () => {
    const [notice] = plan([
      event('step_pending', {
        stepId: 's-9',
        data: { assigneeIds: [ANA], stepName: 'Reconfirmación' },
      }),
    ]);

    expect(notice?.reconfirmation).toBe(true);
  });

  it('aprobado, rechazado y cambios pedidos avisan al solicitante', () => {
    const notices = plan([
      event('step_approved', { actorUserId: ROSA, comment: 'ok', stepId: 's-2' }),
      event('approved'),
      event('step_rejected', { actorUserId: ANA, comment: 'no' }),
      event('changes_requested', { actorUserId: ANA, comment: 'ajusta' }),
    ]);

    expect(notices.map((n) => n.kind)).toEqual(['approved', 'rejected', 'changes_requested']);
    for (const notice of notices) {
      expect(notice.audience).toEqual({ type: 'users', userIds: [REQUESTER] });
    }
  });

  it('«aprobado» recuerda la última firma (quién y con qué comentario)', () => {
    const signature = event('step_approved', { actorUserId: ROSA, comment: 'ok', stepId: 's-2' });
    const [notice] = plan([signature, event('approved')]);

    expect(notice?.decision).toBe(signature);
  });

  it('line_corrected avisa a notifyUserIds sin quien corrigió', () => {
    const [notice] = plan([
      event('line_corrected', {
        actorUserId: LUIS,
        data: { notifyUserIds: [REQUESTER, ANA, ANA, LUIS] },
      }),
    ]);

    expect(notice && recipientsOf(notice, [])).toEqual([REQUESTER, ANA]);
  });

  it('submitted, cancelled y el resto no mandan correo', () => {
    expect(
      plan([event('submitted'), event('resubmitted'), event('cancelled'), event('step_approved')]),
    ).toEqual([]);
  });
});

describe('recordatorios (E5-H3)', () => {
  const reminder = (data: Record<string, unknown> = {}) =>
    event('reminder_sent', {
      id: 'ev-rem',
      stepId: 's-1',
      createdAt: new Date('2026-11-21T10:00:03.000Z'),
      data: { recipientIds: [ANA, ROSA], stepName: 'Almacén', stepKind: 'normal', ...data },
    });

  it('reminder_sent avisa a los destinatarios del evento, sin excluir a nadie', () => {
    const [notice, ...rest] = plan([reminder()]);

    expect(rest).toEqual([]);
    expect(notice).toMatchObject({
      kind: 'reminder',
      scopeId: 's-1',
      reconfirmation: false,
      excludeUserId: null,
      keySuffix: '2026-11-21',
      audience: { type: 'users', userIds: [ANA, ROSA] },
    });
  });

  it('un paso de reconfirmación marca el recordatorio como reconfirmación', () => {
    const [notice] = plan([reminder({ stepKind: 'reconfirmation' })]);

    expect(notice?.reconfirmation).toBe(true);
  });

  it('la clave lleva la fecha UTC: {tipo}/{paso}/{usuario}/{fecha}', () => {
    const [notice] = plan([reminder()]);

    expect(notice && mailKey(notice, ANA)).toBe('reminder/s-1/u-ana/2026-11-21');
  });

  it('sin destinatarios válidos en el evento no hay a quién avisar', () => {
    const [notice] = plan([reminder({ recipientIds: 'nadie' })]);

    expect(notice && recipientsOf(notice, [])).toEqual([]);
  });
});

describe('recipientsOf y mailKey', () => {
  it('deduplica a los asignados y usa los titulares del permiso en el aviso a administradores', () => {
    const [assigned, admins] = plan([
      event('step_pending', { stepId: 's-1', data: { assigneeIds: [ANA, ANA, ROSA] } }),
      event('step_pending', { stepId: 's-2', data: { assigneeIds: [] } }),
    ]);

    expect(assigned && recipientsOf(assigned, [LUIS])).toEqual([ANA, ROSA]);
    expect(admins && recipientsOf(admins, [LUIS, LUIS])).toEqual([LUIS]);
  });

  it('la clave es {tipo}/{paso o evento}/{usuario} y no cambia entre reintentos', () => {
    const [step, corrected] = plan([
      event('step_pending', { stepId: 's-1', data: { assigneeIds: [ANA] } }),
      event('line_corrected', { id: 'ev-line', data: { notifyUserIds: [ANA] } }),
    ]);

    expect(step && mailKey(step, ANA)).toBe('step_pending/s-1/u-ana');
    expect(corrected && mailKey(corrected, ANA)).toBe('line_corrected/ev-line/u-ana');
  });
});
