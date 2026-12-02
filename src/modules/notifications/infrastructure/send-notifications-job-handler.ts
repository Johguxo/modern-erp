// Consumidor de la cola `notifications.send-email` (E5-H2). No hay sesión: reconstruye el Ctx de
// quien actuó (como `documents.render-pdf`) y corre sendRequestNotifications en una transacción
// withTenant. Lo que reintentar no arregla (payload inválido, usuario que ya no es miembro,
// cualquier DomainError, un envío rechazado sin remedio) se registra y el job termina bien. Los
// demás (base, Resend caído o con límite) se relanzan para que la cola reintente con retraso
// creciente (QUEUE_POLICIES).
import { pgErrorCode, type DbTransaction, withTenant } from '@/db';
import { createSessionServices, resolveJobCtx } from '@/modules/identity';
import { isDomainError } from '@/shared/errors';
import type { JobHandler } from '@/shared/ports/job-queue';
import type { Logger } from '@/shared/ports/logger';
import { MailSendError } from '@/shared/ports/mailer';

import type { SendRequestNotificationsDeps } from '../application/ports';
import { sendRequestNotifications } from '../application/send-request-notifications';
import { sendRequestNotificationsPayloadSchema } from '../contracts/send-request-notifications';

export interface SendNotificationsJobOptions {
  readonly logger: Logger;
  /** Arma las dependencias sobre la transacción (la composición compartida con la web). */
  readonly deps: (tx: DbTransaction) => SendRequestNotificationsDeps;
}

export function createSendNotificationsJobHandler(
  options: SendNotificationsJobOptions,
): JobHandler {
  return async (job) => {
    const logger = options.logger.child({ queueJobId: job.id, queue: 'notifications.send-email' });
    const parsed = sendRequestNotificationsPayloadSchema.safeParse(job.payload);
    if (!parsed.success) {
      logger.error({}, 'send-email job ignored: invalid queue payload');
      return;
    }
    const { tenantId, userId, requestId, eventIds } = parsed.data;
    const log = logger.child({ tenantId, requestId });

    const ctx = await resolveJobCtx(
      { userId, tenantId, requestId: job.id },
      createSessionServices(),
    );
    if (!ctx) {
      // Quien actuó ya no es miembro activo: sin Ctx no se puede leer el SOF.
      log.warn({}, 'send-email job ignored: user has no access to the tenant; no email was sent');
      return;
    }

    try {
      const outcome = await withTenant(ctx, (tx) =>
        sendRequestNotifications(ctx, { requestId, eventIds }, options.deps(tx)),
      );
      log.info({ ...outcome }, 'send-email job finished');
    } catch (error) {
      if (isDomainError(error)) {
        log.warn({ code: error.code }, 'send-email job ignored: domain error');
        return;
      }
      if (error instanceof MailSendError && !error.retryable) {
        log.warn({ statusCode: error.statusCode }, 'send-email job ignored: mail rejected');
        return;
      }
      // El fallo se reporta una sola vez, en runJobBatch (que relanza para el reintento).
      log.warn(
        {
          errorName: error instanceof Error ? error.name : typeof error,
          pgCode: pgErrorCode(error),
          statusCode: error instanceof MailSendError ? error.statusCode : undefined,
        },
        'send-email job failed, will retry',
      );
      throw error;
    }
  };
}
