// Consumidor de la cola `approvals.reminders` (E5-H3). Lo dispara el cron horario. Lista los
// tenants con pasos pendientes (conexión dueño, solo ids) y procesa cada uno en su propia
// transacción `withSystemTenant` (ADR-011); el correo se encola después del commit. Nunca relanza:
// la cola no reintenta (retryLimit 0) y la siguiente hora vuelve a evaluar todo. Un tenant que falla
// se registra y no detiene a los demás.
import { pgErrorCode, type DbTransaction } from '@/db';
import { withSystemTenant } from '@/db/system';
import type { SystemCtx } from '@/shared/context';
import type { Clock } from '@/shared/ports/clock';
import type { JobHandler } from '@/shared/ports/job-queue';
import type { Logger } from '@/shared/ports/logger';

import type { RecordRemindersDeps } from '../application/ports';
import { recordDueReminders, type RecordedReminder } from '../application/record-due-reminders';
import { remindersJobPayloadSchema } from '../contracts/reminders-job';
import { MIN_REMINDER_HOURS } from '../domain/reminders';

import type { ReminderTenantLister } from './drizzle-reminder-tenants';

const HOUR_MS = 3_600_000;

export interface RemindersJobOptions {
  readonly logger: Logger;
  readonly clock: Clock;
  /** REMINDER_HOURS del entorno. */
  readonly defaultHours: number;
  readonly listTenants: ReminderTenantLister;
  /** Cliente suspendido, cancelado o sin suscripción vigente: no recibe recordatorios. */
  readonly isReadOnly: (tenantId: string) => Promise<boolean>;
  /** Arma las dependencias sobre la transacción del tenant. */
  readonly deps: (tx: DbTransaction) => RecordRemindersDeps;
  /** Se llama después del commit, una vez por recordatorio: encola el correo. No debe lanzar. */
  readonly notify: (tenantId: string, reminder: RecordedReminder) => Promise<void>;
}

export function createRemindersJobHandler(options: RemindersJobOptions): JobHandler {
  return async (job) => {
    const logger = options.logger.child({ queueJobId: job.id, queue: 'approvals.reminders' });
    if (!remindersJobPayloadSchema.safeParse(job.payload).success) {
      logger.error({}, 'reminders job ignored: invalid queue payload');
      return;
    }

    let tenantIds: readonly string[];
    try {
      const olderThan = new Date(options.clock.now().getTime() - MIN_REMINDER_HOURS * HOUR_MS);
      tenantIds = await options.listTenants(olderThan);
    } catch (error) {
      logger.error(
        { err: error, errorName: errorName(error), pgCode: pgErrorCode(error) },
        'reminders job failed to list tenants',
      );
      return;
    }

    const totals = {
      tenants: tenantIds.length,
      readOnly: 0,
      failed: 0,
      reminders: 0,
      noRecipients: 0,
    };
    for (const tenantId of tenantIds) {
      try {
        if (await options.isReadOnly(tenantId)) {
          totals.readOnly += 1;
          continue;
        }
        const ctx: SystemCtx = { tenantId, requestId: job.id };
        const output = await withSystemTenant(ctx, (tx) =>
          recordDueReminders(ctx, { defaultHours: options.defaultHours }, options.deps(tx)),
        );
        totals.reminders += output.reminders.length;
        totals.noRecipients += output.withoutRecipients;
        for (const reminder of output.reminders) await options.notify(tenantId, reminder);
      } catch (error) {
        totals.failed += 1;
        logger.error(
          { err: error, tenantId, errorName: errorName(error), pgCode: pgErrorCode(error) },
          'reminders job failed for tenant, continuing with the next one',
        );
      }
    }
    logger.info(totals, 'reminders job finished');
  };
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : typeof error);
