// Fábricas de dependencias de approvals (ADR-005): la entrega las arma con la transacción de
// withTenant y se las pasa a los casos de uso.
import type { DbExecutor } from '@/db';
import { createAuditLogFor, createNotificationChannelsFor } from '@/modules/identity';
import type { ClientInfo } from '@/shared/ports/client-info';
import type { Clock } from '@/shared/ports/clock';
import type { Logger } from '@/shared/ports/logger';

import type {
  GetPolicyDeps,
  PolicyAdminDeps,
  PreviewRouteDeps,
  RecordRemindersDeps,
} from '../application/ports';

import { createApproverDirectory } from './approver-directory';
import { createDrizzleEventLog } from './drizzle-event-log';
import { createDrizzlePolicyRepository } from './drizzle-policy-repository';
import { createDrizzleReminderStore } from './drizzle-reminder-store';

export function createPreviewRouteDeps(tx: DbExecutor, logger?: Logger): PreviewRouteDeps {
  return {
    policies: createDrizzlePolicyRepository(tx),
    directory: createApproverDirectory(tx),
    ...(logger ? { logger } : {}),
  };
}

export function createGetPolicyDeps(tx: DbExecutor): GetPolicyDeps {
  return { policies: createDrizzlePolicyRepository(tx), directory: createApproverDirectory(tx) };
}

/** Lo que la entrega aporta a la administración de políticas (además de la transacción). */
export interface PolicyAdminExtras {
  readonly client: ClientInfo;
}

export function createPolicyAdminDeps(tx: DbExecutor, extras: PolicyAdminExtras): PolicyAdminDeps {
  return {
    policies: createDrizzlePolicyRepository(tx),
    directory: createApproverDirectory(tx),
    audit: createAuditLogFor(tx),
    client: extras.client,
  };
}

/** Recordatorios (E5-H3) sobre la transacción de withSystemTenant. */
export function createRecordRemindersDeps(
  tx: DbExecutor,
  extras: { readonly clock: Clock; readonly logger: Logger },
): RecordRemindersDeps {
  return {
    channels: createNotificationChannelsFor(tx, extras.logger),
    store: createDrizzleReminderStore(tx),
    events: createDrizzleEventLog(tx),
    clock: extras.clock,
    logger: extras.logger,
  };
}
