// Composición de los recordatorios (E5-H3, ADR-008/ADR-011): une approvals (qué paso vence) con el
// encolado de `notifications.send-email` y con identity (plan vigente del tenant). Vive fuera de
// src/app porque el worker no puede importar de ahí.
import { getDbAdmin } from '@/db/admin';
import type { RecordedReminder } from '@/modules/approvals';
import {
  createRecordRemindersDeps,
  createReminderTenantLister,
  createRemindersJobHandler,
} from '@/modules/approvals/worker';
import { createSessionServices } from '@/modules/identity';
import { getEnv } from '@/env';
import type { Clock } from '@/shared/ports/clock';
import type { JobHandler, JobQueue } from '@/shared/ports/job-queue';
import type { Logger } from '@/shared/ports/logger';

/** Ventana de deduplicación del job de correo (la clave ya es única por evento). */
const DEDUP_SECONDS = 3600;

/**
 * Encola `notifications.send-email` con solo ids. `userId` es el primer destinatario: el worker
 * arma su contexto para leer el SOF (todos los destinatarios son asignados del paso y lo ven). Un
 * fallo al encolar se registra y no detiene al job: el siguiente recordatorio sale al día siguiente.
 */
export function createReminderNotifier(deps: {
  readonly queue: JobQueue;
  readonly logger: Logger;
}) {
  return async (tenantId: string, reminder: RecordedReminder): Promise<void> => {
    const [userId] = reminder.recipientIds;
    if (userId === undefined) return;
    try {
      await deps.queue.enqueue(
        'notifications.send-email',
        { tenantId, userId, requestId: reminder.requestId, eventIds: [reminder.eventId] },
        { singletonKey: `notify:${reminder.eventId}`, singletonSeconds: DEDUP_SECONDS },
      );
    } catch (error) {
      deps.logger.warn(
        { err: error, tenantId, requestId: reminder.requestId },
        'reminder enqueue failed: approvers will not get an email for this reminder',
      );
    }
  };
}

/** El consumidor de `approvals.reminders` con sus dependencias reales (worker). */
export function createRemindersJob(shared: {
  readonly clock: Clock;
  readonly logger: Logger;
  readonly queue: JobQueue;
}): JobHandler {
  const { entitlements } = createSessionServices();
  return createRemindersJobHandler({
    logger: shared.logger,
    clock: shared.clock,
    defaultHours: getEnv().REMINDER_HOURS,
    listTenants: createReminderTenantLister(getDbAdmin()),
    isReadOnly: (tenantId) => entitlements.isReadOnly(tenantId),
    deps: (tx) => createRecordRemindersDeps(tx, { clock: shared.clock, logger: shared.logger }),
    notify: createReminderNotifier({ queue: shared.queue, logger: shared.logger }),
  });
}
