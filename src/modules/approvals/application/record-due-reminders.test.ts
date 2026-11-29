// E5-H3 · recordDueReminders con dependencias en memoria: canal, lock, vencimiento y evento escrito.
import { describe, expect, it, vi } from 'vitest';

import type { SystemCtx } from '@/shared/context';
import type { Logger } from '@/shared/ports/logger';

import { hourSlot, type ReminderCandidate } from '../domain/reminders';

import type { NewApprovalEvent, RecordRemindersDeps } from './ports';
import { recordDueReminders, REMINDER_BATCH_LIMIT } from './record-due-reminders';

const TENANT = '11111111-1111-4111-8111-111111111111';
const ctx: SystemCtx = { tenantId: TENANT, requestId: 'job-1' };
const NOW = new Date('2026-03-02T10:30:00.000Z');

function silentLogger(): Logger {
  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
  };
  return logger;
}

const candidate = (overrides: Partial<ReminderCandidate> = {}): ReminderCandidate => ({
  stepId: 'step-1',
  requestId: 'req-1',
  instanceId: 'inst-1',
  stepName: 'Almacén',
  stepKind: 'normal',
  pendingSince: new Date('2026-03-01T10:00:00.000Z'),
  settings: {},
  lastReminderAt: null,
  recipientIds: ['u1', 'u2'],
  ...overrides,
});

function setup(
  options: {
    channels?: string[];
    locked?: boolean;
    candidates?: ReminderCandidate[];
  } = {},
) {
  const appended: NewApprovalEvent[] = [];
  const candidatesCalls: Parameters<RecordRemindersDeps['store']['candidates']>[1][] = [];
  const deps: RecordRemindersDeps = {
    channels: () => Promise.resolve(options.channels ?? ['email']),
    store: {
      tryLock: () => Promise.resolve(options.locked ?? true),
      candidates: (_tenantId, query) => {
        candidatesCalls.push(query);
        return Promise.resolve(options.candidates ?? [candidate()]);
      },
    },
    events: {
      append: (_tenantId, event) => {
        appended.push(event);
        return Promise.resolve({ id: `event-${appended.length}` });
      },
    },
    clock: { now: () => NOW },
    logger: silentLogger(),
  };
  return { deps, appended, candidatesCalls };
}

describe('recordDueReminders', () => {
  it('escribe un reminder_sent del sistema por cada paso vencido', async () => {
    const { deps, appended, candidatesCalls } = setup();

    const output = await recordDueReminders(ctx, { defaultHours: 24 }, deps);

    expect(output.reminders).toEqual([
      { eventId: 'event-1', requestId: 'req-1', recipientIds: ['u1', 'u2'] },
    ]);
    expect(appended).toEqual([
      {
        requestId: 'req-1',
        instanceId: 'inst-1',
        stepId: 'step-1',
        type: 'reminder_sent',
        actorUserId: null,
        comment: null,
        data: {
          recipientIds: ['u1', 'u2'],
          stepName: 'Almacén',
          stepKind: 'normal',
          pendingSince: '2026-03-01T10:00:00.000Z',
          reminderHours: 24,
          slot: hourSlot(NOW),
        },
      },
    ]);
    expect(candidatesCalls).toEqual([
      {
        now: NOW,
        defaultHours: 24,
        olderThan: new Date('2026-03-02T09:30:00.000Z'),
        limit: REMINDER_BATCH_LIMIT,
      },
    ]);
  });

  it('sin canal email no toma el lock ni escribe eventos', async () => {
    const tryLock = vi.fn(() => Promise.resolve(true));
    const { deps, appended } = setup({ channels: ['whatsapp'] });

    const output = await recordDueReminders(
      ctx,
      { defaultHours: 24 },
      { ...deps, store: { ...deps.store, tryLock } },
    );

    expect(output.reminders).toEqual([]);
    expect(appended).toEqual([]);
    expect(tryLock).not.toHaveBeenCalled();
  });

  it('si otra corrida tiene el lock, no lee candidatos ni escribe', async () => {
    const { deps, appended, candidatesCalls } = setup({ locked: false });

    const output = await recordDueReminders(ctx, { defaultHours: 24 }, deps);

    expect(output.reminders).toEqual([]);
    expect(appended).toEqual([]);
    expect(candidatesCalls).toEqual([]);
  });

  it('no escribe para los pasos sin destinatarios y los cuenta', async () => {
    const { deps, appended } = setup({ candidates: [candidate({ recipientIds: [] })] });

    const output = await recordDueReminders(ctx, { defaultHours: 24 }, deps);

    expect(output).toEqual({ reminders: [], withoutRecipients: 1 });
    expect(appended).toEqual([]);
  });

  it('no escribe para los pasos que aún no vencen o ya recibieron uno en la franja', async () => {
    const { deps, appended } = setup({
      candidates: [
        candidate({ stepId: 'fresh', pendingSince: new Date('2026-03-02T09:30:00.000Z') }),
        candidate({ stepId: 'recent', lastReminderAt: new Date('2026-03-01T22:00:00.000Z') }),
      ],
    });

    const output = await recordDueReminders(ctx, { defaultHours: 24 }, deps);

    expect(output.reminders).toEqual([]);
    expect(appended).toEqual([]);
  });

  it('un paso con su recordatorio de hace 24 franjas vuelve a salir', async () => {
    const { deps, appended } = setup({
      candidates: [candidate({ lastReminderAt: new Date('2026-03-01T10:05:00.000Z') })],
    });

    await recordDueReminders(ctx, { defaultHours: 24 }, deps);

    expect(appended).toHaveLength(1);
  });
});
