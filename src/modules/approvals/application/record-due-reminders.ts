// Registrar los recordatorios que toca enviar a un tenant (E5-H3, flujo §6). Corre en el worker,
// dentro de withSystemTenant (ADR-011): sin usuario, con RLS limitada al tenant. Solo escribe los
// eventos `reminder_sent` (actor `system`); el correo lo encola quien llama después del commit.
import type { SystemCtx } from '@/shared/context';

import { dueReminders, MIN_REMINDER_HOURS } from '../domain/reminders';

import type { RecordRemindersDeps } from './ports';

/** Tope de pasos por tenant y por corrida; el resto sale en la hora siguiente. */
export const REMINDER_BATCH_LIMIT = 500;

const HOUR_MS = 3_600_000;

export interface RecordRemindersInput {
  /** REMINDER_HOURS del entorno: vale cuando la política no define `reminder_hours`. */
  readonly defaultHours: number;
}

/** Un recordatorio ya escrito, con lo que hace falta para encolar su correo. */
export interface RecordedReminder {
  readonly eventId: string;
  readonly requestId: string;
  readonly recipientIds: readonly string[];
}

export interface RecordRemindersOutput {
  readonly reminders: readonly RecordedReminder[];
  /** Pasos vencidos sin asignados activos: no reciben recordatorio. */
  readonly withoutRecipients: number;
}

const NOTHING: RecordRemindersOutput = { reminders: [], withoutRecipients: 0 };

export async function recordDueReminders(
  ctx: SystemCtx,
  input: RecordRemindersInput,
  deps: RecordRemindersDeps,
): Promise<RecordRemindersOutput> {
  const { tenantId } = ctx;
  const log = deps.logger.child({ tenantId, requestId: ctx.requestId });

  const channels = await deps.channels(tenantId);
  if (!channels.includes('email')) {
    // Sin correo no hay recordatorio: un evento diría en la línea de tiempo algo que no salió.
    log.info({}, 'reminders skipped: email channel is off');
    return NOTHING;
  }
  if (!(await deps.store.tryLock(tenantId))) {
    log.info({}, 'reminders skipped: another run holds the tenant lock');
    return NOTHING;
  }

  const now = deps.clock.now();
  const candidates = await deps.store.candidates(tenantId, {
    now,
    defaultHours: input.defaultHours,
    // Ningún paso puede vencer antes de la hora mínima de la política.
    olderThan: new Date(now.getTime() - MIN_REMINDER_HOURS * HOUR_MS),
    limit: REMINDER_BATCH_LIMIT,
  });
  const { due, withoutRecipients } = dueReminders(candidates, {
    now,
    defaultHours: input.defaultHours,
  });
  if (withoutRecipients.length > 0) {
    log.debug(
      { stepIds: withoutRecipients.map((step) => step.stepId) },
      'reminders skipped: steps without active assignees',
    );
  }

  const reminders: RecordedReminder[] = [];
  for (const reminder of due) {
    const { id } = await deps.events.append(tenantId, {
      requestId: reminder.requestId,
      instanceId: reminder.instanceId,
      stepId: reminder.stepId,
      type: 'reminder_sent',
      actorUserId: null,
      comment: null,
      data: {
        recipientIds: [...reminder.recipientIds],
        stepName: reminder.stepName,
        stepKind: reminder.stepKind,
        pendingSince: reminder.pendingSince.toISOString(),
        reminderHours: reminder.reminderHours,
        slot: reminder.slot,
      },
    });
    reminders.push({
      eventId: id,
      requestId: reminder.requestId,
      recipientIds: reminder.recipientIds,
    });
  }
  return { reminders, withoutRecipients: withoutRecipients.length };
}
