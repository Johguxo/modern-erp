// Puertos de notifications (E5-H2). La composición los une con approvals (eventos), requests (el
// SOF) e identity (contactos, canales y marca) sin que los módulos se importen entre sí (ADR-008).
import type { Ctx } from '@/shared/context';
import type { Permission } from '@/shared/permissions';
import type { Logger } from '@/shared/ports/logger';
import type { Mailer } from '@/shared/ports/mailer';

import type { NotificationEvent } from '../domain/plan-notifications';

/** Lo que los correos saben del SOF (copia plana del detalle de requests). */
export interface RequestSummary {
  readonly id: string;
  readonly number: string | null;
  readonly requesterId: string;
  readonly requesterName: string | null;
  readonly costCenterLabel: string | null;
  readonly reason: string | null;
  /** Texto decimal (ADR-005). */
  readonly totalAmount: string;
  readonly currency: 'PEN' | 'USD';
  readonly submittedAt: string | null;
}

export interface NotificationContact {
  readonly userId: string;
  readonly email: string;
  readonly fullName: string;
}

export interface NotificationBrand {
  readonly displayName: string;
  readonly primaryColor: string | null;
  /** URL pública y absoluta del logo; null si no hay. */
  readonly logoUrl: string | null;
}

export interface SendRequestNotificationsDeps {
  /** `tenant_settings.notification_channels`; solo `email` habilita el envío. */
  channels(tenantId: string): Promise<readonly string[]>;
  /** Eventos de la solicitud con esos ids; ignora los de otro tenant o de otra solicitud. */
  events: {
    eventsOf(
      tenantId: string,
      requestId: string,
      ids: readonly string[],
    ): Promise<readonly NotificationEvent[]>;
  };
  /** El SOF con las reglas de visibilidad de `ctx`; lanza un error de dominio si no lo ve. */
  requests: { summaryOf(ctx: Ctx, requestId: string): Promise<RequestSummary> };
  contacts: {
    contactsOf(
      tenantId: string,
      userIds: readonly string[],
    ): Promise<readonly NotificationContact[]>;
    contactsWithPermission(
      tenantId: string,
      permission: Permission,
    ): Promise<readonly NotificationContact[]>;
  };
  /** Nombres de usuarios del tenant por id (quien decidió o corrigió). */
  names(tenantId: string, userIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  brand: { load(ctx: Ctx): Promise<NotificationBrand> };
  mailer: Mailer;
  /** APP_URL: base de los enlaces absolutos de los correos. */
  appUrl: string;
  logger: Logger;
}
