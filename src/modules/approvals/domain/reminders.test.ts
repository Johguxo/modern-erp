// E5-H3 · Reglas puras de los recordatorios: `reminder_hours`, franjas horarias y vencimiento.
import { describe, expect, it } from 'vitest';

import {
  dueReminders,
  hourSlot,
  isReminderDue,
  reminderHoursOf,
  type ReminderCandidate,
} from './reminders';

const at = (iso: string) => new Date(iso);

describe('reminderHoursOf', () => {
  it.each([
    [{ reminder_hours: 48 }, 48],
    [{ reminder_hours: '12' }, 12],
    [{ reminder_hours: ' 6 ' }, 6],
    [{ reminder_hours: 1 }, 1],
    [{ reminder_hours: 720 }, 720],
  ])('acepta %j', (settings, expected) => {
    expect(reminderHoursOf(settings, 24)).toBe(expected);
  });

  it.each([
    [{}],
    [null],
    [undefined],
    ['texto'],
    [[]],
    [{ reminder_hours: 0 }],
    [{ reminder_hours: 721 }],
    [{ reminder_hours: -3 }],
    [{ reminder_hours: 1.5 }],
    [{ reminder_hours: '1.5' }],
    [{ reminder_hours: '1e2' }],
    [{ reminder_hours: 'abc' }],
    [{ reminder_hours: null }],
    [{ reminder_hours: true }],
  ])('usa el valor por defecto con %j', (settings) => {
    expect(reminderHoursOf(settings, 24)).toBe(24);
  });
});

describe('hourSlot', () => {
  it('es el mismo número dentro de una hora y sube en la siguiente', () => {
    expect(hourSlot(at('2026-03-01T10:00:00.000Z'))).toBe(hourSlot(at('2026-03-01T10:59:59.999Z')));
    expect(hourSlot(at('2026-03-01T11:00:00.000Z'))).toBe(
      hourSlot(at('2026-03-01T10:00:00.000Z')) + 1,
    );
  });
});

describe('isReminderDue', () => {
  const pendingSince = at('2026-03-01T10:00:00.000Z');

  it('el primero sale justo a las reminderHours (inclusivo), no antes', () => {
    const base = { pendingSince, lastReminderAt: null, reminderHours: 24 };
    expect(isReminderDue({ ...base, now: at('2026-03-02T09:59:59.999Z') })).toBe(false);
    expect(isReminderDue({ ...base, now: at('2026-03-02T10:00:00.000Z') })).toBe(true);
  });

  it('los siguientes salen por franja: 24 horas completas de diferencia', () => {
    const base = {
      pendingSince,
      reminderHours: 24,
      lastReminderAt: at('2026-03-02T10:00:03.000Z'),
    };
    expect(isReminderDue({ ...base, now: at('2026-03-03T09:00:00.000Z') })).toBe(false);
    // El último se envió a las 10:00:03; la hora en punto de mañana ya cuenta como 24 franjas.
    expect(isReminderDue({ ...base, now: at('2026-03-03T10:00:00.000Z') })).toBe(true);
  });

  it('no se corre una hora por día aunque el cron tarde unos minutos', () => {
    const base = {
      pendingSince,
      reminderHours: 24,
      lastReminderAt: at('2026-03-02T10:17:00.000Z'),
    };
    expect(isReminderDue({ ...base, now: at('2026-03-03T09:59:00.000Z') })).toBe(false);
    expect(isReminderDue({ ...base, now: at('2026-03-03T10:00:00.000Z') })).toBe(true);
  });
});

const candidate = (overrides: Partial<ReminderCandidate> = {}): ReminderCandidate => ({
  stepId: 'step-1',
  requestId: 'req-1',
  instanceId: 'inst-1',
  stepName: 'Almacén',
  stepKind: 'normal',
  pendingSince: at('2026-03-01T10:00:00.000Z'),
  settings: {},
  lastReminderAt: null,
  recipientIds: ['u1', 'u2'],
  ...overrides,
});

describe('dueReminders', () => {
  const now = at('2026-03-02T10:30:00.000Z');

  it('devuelve el paso vencido con sus horas, destinatarios y franja', () => {
    const result = dueReminders([candidate()], { now, defaultHours: 24 });

    expect(result.withoutRecipients).toEqual([]);
    expect(result.due).toEqual([
      {
        stepId: 'step-1',
        requestId: 'req-1',
        instanceId: 'inst-1',
        stepName: 'Almacén',
        stepKind: 'normal',
        pendingSince: at('2026-03-01T10:00:00.000Z'),
        recipientIds: ['u1', 'u2'],
        reminderHours: 24,
        slot: hourSlot(now),
      },
    ]);
  });

  it('respeta las horas de la política de cada paso', () => {
    const result = dueReminders(
      [candidate({ settings: { reminder_hours: 48 } }), candidate({ stepId: 'step-2' })],
      { now, defaultHours: 24 },
    );

    expect(result.due.map((r) => r.stepId)).toEqual(['step-2']);
  });

  it('excluye los pasos sin destinatarios y los deja aparte', () => {
    const empty = candidate({ stepId: 'step-3', recipientIds: [] });
    const result = dueReminders([empty], { now, defaultHours: 24 });

    expect(result.due).toEqual([]);
    expect(result.withoutRecipients).toEqual([empty]);
  });

  it('no incluye los pasos que aún no vencen', () => {
    const fresh = candidate({ pendingSince: at('2026-03-02T09:00:00.000Z') });
    const result = dueReminders([fresh], { now, defaultHours: 24 });

    expect(result.due).toEqual([]);
    expect(result.withoutRecipients).toEqual([]);
  });
});
