// Composición de notifications (E5-H2, ADR-008/ADR-010): lo que la web y el worker comparten para
// avisar de lo que pasa en las aprobaciones. Vive fuera de src/app porque el worker no puede
// importar de ahí. Es el único lugar que une notifications con approvals (los eventos), requests (el
// SOF), identity (contactos, canales y marca) y el mailer; `requests` solo ve el puerto
// RequestNotifier.
import type { DbExecutor } from '@/db';
import { createApprovalEngine } from '@/modules/approvals';
import {
  createContactsFor,
  createNotificationChannelsFor,
  createSettingsDeps,
  createUserNamesFor,
  getCompanyBrand,
} from '@/modules/identity';
import type {
  NotificationBrand,
  RequestSummary,
  SendRequestNotificationsDeps,
} from '@/modules/notifications';
import {
  createGetRequestDetailDeps,
  getRequestDetail,
  type RequestDetail,
  type RequestNotifier,
} from '@/modules/requests';
import { getBrandStorage } from '@/composition/brand-storage';
import { getMailer } from '@/composition/mailer';
import { readOnlyRequestsExtras } from '@/composition/requests';
import { getEnv } from '@/env';
import { cryptoIdGenerator } from '@/shared/adapters/crypto-id-generator';
import type { Ctx } from '@/shared/context';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';
import type { AfterCommit } from '@/shared/ports/after-commit';
import type { Clock } from '@/shared/ports/clock';
import type { JobQueue } from '@/shared/ports/job-queue';
import type { PublicFileStorage } from '@/shared/ports/file-storage';
import type { Logger } from '@/shared/ports/logger';
import type { Mailer } from '@/shared/ports/mailer';

type Shared = { readonly clock: Clock; readonly logger: Logger };

/** Copia plana del detalle de requests: lo único que notifications sabe de un SOF. */
export function toRequestSummary(detail: RequestDetail): RequestSummary {
  return {
    id: detail.id,
    number: detail.number,
    requesterId: detail.requesterId,
    requesterName: detail.requesterName,
    costCenterLabel: detail.costCenterLabel,
    reason: detail.reason,
    totalAmount: detail.totalAmount,
    currency: detail.currency,
    submittedAt: detail.submittedAt,
  };
}

function brandReader(
  tx: DbExecutor,
  shared: Shared,
  storage?: PublicFileStorage,
): { load(ctx: Ctx): Promise<NotificationBrand> } {
  return {
    async load(ctx) {
      const brand = await getCompanyBrand(
        ctx,
        createSettingsDeps(tx, {
          storage: storage ?? getBrandStorage(),
          ids: cryptoIdGenerator,
          logger: shared.logger,
          client: UNKNOWN_CLIENT,
          afterCommit: () => undefined,
        }),
      );
      return {
        displayName: brand.displayName,
        primaryColor: brand.primaryColor,
        logoUrl: brand.logoUrl,
      };
    },
  };
}

/** Todo lo que sendRequestNotifications necesita sobre la transacción `tx` (worker). */
export function sendNotificationsDeps(
  tx: DbExecutor,
  shared: Shared,
  /** Solo para pruebas: reemplaza el correo, la URL base o el Storage de los logos. */
  overrides: {
    readonly mailer?: Mailer;
    readonly appUrl?: string;
    readonly brandStorage?: PublicFileStorage;
  } = {},
): SendRequestNotificationsDeps {
  const engine = createApprovalEngine(tx, { clock: shared.clock, logger: shared.logger });
  return {
    channels: createNotificationChannelsFor(tx, shared.logger),
    events: engine.events,
    requests: {
      async summaryOf(ctx, requestId) {
        const detail = await getRequestDetail(
          ctx,
          { id: requestId },
          createGetRequestDetailDeps(tx, readOnlyRequestsExtras(tx, shared)),
        );
        return toRequestSummary(detail);
      },
    },
    contacts: createContactsFor(tx),
    names: createUserNamesFor(tx),
    brand: brandReader(tx, shared, overrides.brandStorage),
    mailer: overrides.mailer ?? getMailer(),
    appUrl: overrides.appUrl ?? getEnv().APP_URL,
    logger: shared.logger,
  };
}

/** Ventana de deduplicación del job (la clave ya es única por evento). */
const DEDUP_SECONDS = 3600;

/**
 * RequestNotifier de `requests`: encola `notifications.send-email` después del commit
 * (afterCommit) solo con ids; el worker resuelve el resto. Un fallo al encolar se registra y nunca
 * hace fallar la acción del usuario: el aviso perdido lo cubren los recordatorios (E5-H3).
 */
export function createRequestNotifier(deps: {
  readonly afterCommit: AfterCommit;
  readonly queue: JobQueue;
  readonly logger: Logger;
}): RequestNotifier {
  return {
    notify(ctx, { requestId, eventIds }) {
      const [first] = eventIds;
      if (first === undefined) return;
      deps.afterCommit(async () => {
        try {
          await deps.queue.enqueue(
            'notifications.send-email',
            { tenantId: ctx.tenantId, userId: ctx.userId, requestId, eventIds: [...eventIds] },
            { singletonKey: `notify:${first}`, singletonSeconds: DEDUP_SECONDS },
          );
        } catch (error) {
          deps.logger.warn(
            { err: error, tenantId: ctx.tenantId, requestId },
            'notification enqueue failed: approvers will not get an email for this action',
          );
        }
      });
    },
  };
}
