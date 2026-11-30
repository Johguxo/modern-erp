// Enviar los avisos de aprobación de una acción (E5-H2). Corre en el worker, dentro de withTenant,
// con el contexto de quien actuó. Todo se resuelve aquí y no al encolar: canales, eventos, resumen
// del SOF, contactos activos, marca y enlaces. Cada correo lleva una clave de idempotencia estable,
// así que un reintento del job no duplica lo que ya salió. Si un envío falla de forma reintentable,
// se intentan igual los demás y se lanza el primer error al final.
import type { Ctx } from '@/shared/context';
import { MailSendError, type MailMessage } from '@/shared/ports/mailer';

import {
  mailKey,
  planNotifications,
  recipientsOf,
  type Notice,
} from '../domain/plan-notifications';

import type {
  NotificationBrand,
  NotificationContact,
  RequestSummary,
  SendRequestNotificationsDeps,
} from './ports';

export interface SendRequestNotificationsInput {
  readonly requestId: string;
  readonly eventIds: readonly string[];
}

export interface SendRequestNotificationsOutput {
  readonly sent: number;
  /** Envíos que fallaron sin remedio (dirección rechazada...): no se reintentan. */
  readonly skipped: number;
}

const NOTHING: SendRequestNotificationsOutput = { sent: 0, skipped: 0 };
const POLICY_PATH = '/configuracion/aprobaciones';

const absolute = (appUrl: string, path: string): string => new URL(path, appUrl).toString();

const stringOf = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : fallback;

export async function sendRequestNotifications(
  ctx: Ctx,
  input: SendRequestNotificationsInput,
  deps: SendRequestNotificationsDeps,
): Promise<SendRequestNotificationsOutput> {
  const { tenantId } = ctx;
  const channels = await deps.channels(tenantId);
  if (!channels.includes('email')) {
    deps.logger.info(
      { tenantId, requestId: input.requestId },
      'notifications skipped: email channel is off',
    );
    return NOTHING;
  }

  const events = await deps.events.eventsOf(tenantId, input.requestId, input.eventIds);
  if (events.length === 0) return NOTHING;

  const request = await deps.requests.summaryOf(ctx, input.requestId);
  const notices = planNotifications({ events, requesterId: request.requesterId });
  if (notices.length === 0) return NOTHING;

  const needsPolicyAdmins = notices.some((notice) => notice.audience.type === 'permission');
  const holders = needsPolicyAdmins
    ? await deps.contacts.contactsWithPermission(tenantId, 'approval_policies.manage')
    : [];
  const holderIds = holders.map((contact) => contact.userId);

  const recipients = new Map(
    notices.map((notice) => [notice, recipientsOf(notice, holderIds)] as const),
  );
  const userIds = new Set<string>();
  for (const ids of recipients.values()) for (const id of ids) userIds.add(id);
  // Solo reciben los miembros activos que `contactsOf` devuelve; el resto se ignora.
  const contacts = new Map<string, NotificationContact>(
    [...holders, ...(await deps.contacts.contactsOf(tenantId, [...userIds]))].map(
      (contact) => [contact.userId, contact] as const,
    ),
  );
  if (![...recipients.values()].some((ids) => ids.some((id) => contacts.has(id)))) return NOTHING;

  const actorIds = new Set(
    notices.flatMap((notice) => [notice.event.actorUserId, notice.decision?.actorUserId ?? null]),
  );
  const names = await deps.names(
    tenantId,
    [...actorIds].filter((id): id is string => id !== null),
  );
  const brand = await deps.brand.load(ctx);

  let sent = 0;
  let skipped = 0;
  const failures: unknown[] = [];
  for (const notice of notices) {
    for (const userId of recipients.get(notice) ?? []) {
      const contact = contacts.get(userId);
      if (!contact) continue;
      const message = buildMessage(ctx, notice, {
        contact,
        request,
        brand,
        names,
        appUrl: deps.appUrl,
      });
      try {
        await deps.mailer.send({ ...message, idempotencyKey: mailKey(notice, userId) });
        sent += 1;
      } catch (error) {
        if (error instanceof MailSendError && !error.retryable) {
          skipped += 1;
          deps.logger.warn(
            {
              tenantId,
              requestId: input.requestId,
              kind: notice.kind,
              statusCode: error.statusCode,
            },
            'notification email rejected, not retrying',
          );
        } else {
          failures.push(error);
          deps.logger.warn(
            {
              tenantId,
              requestId: input.requestId,
              kind: notice.kind,
              errorName: error instanceof Error ? error.name : 'unknown',
              statusCode: error instanceof MailSendError ? error.statusCode : undefined,
            },
            'notification email failed, will retry',
          );
        }
      }
    }
  }
  // Reintentar el job repite los envíos; las claves de idempotencia evitan los duplicados.
  if (failures.length > 0) throw failures[0];
  return { sent, skipped };
}

function buildMessage(
  ctx: Ctx,
  notice: Notice,
  context: {
    contact: NotificationContact;
    request: RequestSummary;
    brand: NotificationBrand;
    names: ReadonlyMap<string, string>;
    appUrl: string;
  },
): MailMessage {
  const { contact, request, brand, names, appUrl } = context;
  const { event } = notice;
  const summary = {
    displayName: brand.displayName,
    logoUrl: brand.logoUrl,
    primaryColor: brand.primaryColor,
    number: request.number ?? 'SOF',
    requesterName: request.requesterName ?? '',
    costCenterLabel: request.costCenterLabel,
    reason: request.reason,
    totalAmount: request.totalAmount,
    currency: request.currency,
    url: absolute(appUrl, `/solicitudes/${request.id}`),
  };
  const envelope = {
    to: [contact.email],
    tenantId: ctx.tenantId,
    locale: ctx.locale,
    timezone: ctx.timezone,
  };
  const nameOf = (userId: string | null): string | null =>
    userId === null ? null : (names.get(userId) ?? null);

  switch (notice.kind) {
    case 'step_pending':
      return {
        ...envelope,
        template: 'approvals.step_pending',
        data: {
          ...summary,
          recipientName: contact.fullName,
          stepName: stringOf(event.data.stepName, ''),
          reconfirmation: notice.reconfirmation,
          submittedAt: request.submittedAt,
        },
      };
    case 'reminder':
      return {
        ...envelope,
        template: 'approvals.step_pending',
        data: {
          ...summary,
          recipientName: contact.fullName,
          stepName: stringOf(event.data.stepName, ''),
          reconfirmation: notice.reconfirmation,
          submittedAt: request.submittedAt,
          reminder: true,
          pendingSince:
            typeof event.data.pendingSince === 'string' ? event.data.pendingSince : null,
        },
      };
    case 'no_assignees':
      return {
        ...envelope,
        template: 'approvals.no_assignees',
        data: {
          ...summary,
          recipientName: contact.fullName,
          stepName: stringOf(event.data.stepName, ''),
          policyUrl: absolute(appUrl, POLICY_PATH),
        },
      };
    case 'approved':
    case 'rejected':
    case 'changes_requested': {
      // «Aprobado» lo escribe el sistema: quien decidió es el autor de la última firma.
      const decision = notice.decision ?? event;
      const data = {
        ...summary,
        recipientName: contact.fullName,
        decidedByName: nameOf(decision.actorUserId),
        stepName: typeof decision.data.stepName === 'string' ? decision.data.stepName : null,
        decidedAt: decision.createdAt.toISOString(),
        comment: decision.comment,
      };
      if (notice.kind === 'approved') return { ...envelope, template: 'requests.approved', data };
      if (notice.kind === 'rejected') return { ...envelope, template: 'requests.rejected', data };
      return { ...envelope, template: 'requests.changes_requested', data };
    }
    case 'line_corrected':
      return {
        ...envelope,
        template: 'requests.line_corrected',
        data: {
          ...summary,
          recipientName: contact.fullName,
          lineNo: typeof event.data.lineNo === 'number' ? event.data.lineNo : 0,
          changeType: changeTypeOf(event.data.changeType),
          reason: event.comment ?? '',
          correctedByName: nameOf(event.actorUserId),
          correctedAt: event.createdAt.toISOString(),
          previousTotal: stringOf(event.data.previousTotal, request.totalAmount),
          newTotal: stringOf(event.data.newTotal, request.totalAmount),
          reconfirmation: notice.reconfirmation,
        },
      };
  }
}

function changeTypeOf(value: unknown): 'update' | 'add' | 'remove' {
  return value === 'add' || value === 'remove' ? value : 'update';
}
