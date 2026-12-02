// Fábricas de dependencias de requests (ADR-005): la entrega las arma con la transacción de
// withTenant (o getDbAdmin en la consola) y se las pasa a los casos de uso.
import type { DbExecutor } from '@/db';
import { getDbAdmin } from '@/db/admin';
import type { CatalogExtras } from '@/modules/catalog';
import { createAuditLogFor, createTenantCurrencyFor } from '@/modules/identity';
import type { ClientInfo } from '@/shared/ports/client-info';
import type { Clock } from '@/shared/ports/clock';
import type { Logger } from '@/shared/ports/logger';

import type {
  ApprovalAssignments,
  ApprovalCanceller,
  ApprovalCorrector,
  ApprovalDecider,
  ApprovalDeliveryLog,
  ApprovalStarter,
  ApprovalTimeline,
  DeliveryPreviewDeps,
  GetRequestDeps,
  GetRequestDetailDeps,
  ListRequestsDeps,
  PdfScheduler,
  PlatformSequenceDeps,
  RequestNotifier,
  RequestsDeps,
  SequenceDeps,
  StockRecorder,
} from '../application/ports';

import { createCatalogLookup } from './catalog-lookup';
import { createDrizzleDocumentSequenceRepository } from './drizzle-document-sequence-repository';
import { createDrizzleRequestQueryRepository } from './drizzle-request-query-repository';
import { createDrizzleRequestRepository } from './drizzle-request-repository';
import { createDrizzleRequestsPlatformStore } from './drizzle-requests-platform-store';
import { noopApprovalAssignments } from './noop-approval-assignments';
import { noopApprovalCanceller } from './noop-approval-canceller';
import { noopApprovalStarter } from './noop-approval-starter';
import { unavailableApprovalCorrector } from './unavailable-approval-corrector';
import { unavailableApprovalDecider } from './unavailable-approval-decider';
import { createRequestLabels } from './request-labels';
import { silentLogger } from './silent-logger';
import { unavailableApprovalDeliveryLog } from './unavailable-approval-delivery-log';
import { unavailablePdfScheduler } from './unavailable-pdf-scheduler';
import { unavailableRequestNotifier } from './unavailable-request-notifier';
import { unavailableStockRecorder } from './unavailable-stock-recorder';

/** Lo que la entrega aporta a requests (además de la transacción). */
export interface RequestsExtras {
  readonly client: ClientInfo;
  readonly clock: Clock;
  /**
   * El motor de aprobaciones (E4-H2) conectado por la entrega. Los valores por omisión no hacen nada
   * y solo sirven para pruebas: un envío sin `approvals` no crea instancia.
   */
  readonly approvals?: ApprovalStarter;
  readonly canceller?: ApprovalCanceller;
  readonly assignments?: ApprovalAssignments;
  readonly decider?: ApprovalDecider;
  readonly corrector?: ApprovalCorrector;
  /** Programa el PDF al aprobar (E5-H1); por omisión falla, para no olvidarlo. */
  readonly pdf?: PdfScheduler;
  /** Encola los correos de aprobación (E5-H2); por omisión falla, para no olvidarlo. */
  readonly notifier?: RequestNotifier;
  readonly timeline?: ApprovalTimeline;
  /** Salida de almacén y saldos de la entrega (E6-H3); por omisión falla, para no olvidarlo. */
  readonly stock?: StockRecorder;
  /** Evento `delivered` del motor (E6-H3); por omisión falla, para no olvidarlo. */
  readonly delivery?: ApprovalDeliveryLog;
  /** Avisos del caso de uso (por ejemplo, una entrega repetida); por omisión no registra. */
  readonly logger?: Logger;
}

export function createRequestsDeps(tx: DbExecutor, extras: RequestsExtras): RequestsDeps {
  const catalogExtras: CatalogExtras = { client: extras.client };
  const currencyOf = createTenantCurrencyFor(tx);
  return {
    requests: createDrizzleRequestRepository(tx),
    sequences: createDrizzleDocumentSequenceRepository(tx),
    catalog: createCatalogLookup(tx, catalogExtras),
    currency: { currencyOf },
    approvals: extras.approvals ?? noopApprovalStarter,
    assignments: extras.assignments ?? noopApprovalAssignments,
    canceller: extras.canceller ?? noopApprovalCanceller,
    decider: extras.decider ?? unavailableApprovalDecider,
    corrector: extras.corrector ?? unavailableApprovalCorrector,
    pdf: extras.pdf ?? unavailablePdfScheduler,
    notifier: extras.notifier ?? unavailableRequestNotifier,
    stock: extras.stock ?? unavailableStockRecorder,
    deliveryLog: extras.delivery ?? unavailableApprovalDeliveryLog,
    logger: extras.logger ?? silentLogger,
    audit: createAuditLogFor(tx),
    client: extras.client,
    clock: extras.clock,
  };
}

/** Solo la secuencia de numeración (configuración de la empresa): sin catálogo ni reloj. */
export function createSequenceDeps(
  tx: DbExecutor,
  extras: { readonly client: ClientInfo },
): SequenceDeps {
  return {
    sequences: createDrizzleDocumentSequenceRepository(tx),
    audit: createAuditLogFor(tx),
    client: extras.client,
  };
}

/** Lectura de una solicitud (sin auditoría ni reloj). */
export function createGetRequestDeps(
  tx: DbExecutor,
  extras: { readonly assignments: ApprovalAssignments },
): GetRequestDeps {
  return {
    requests: createDrizzleRequestRepository(tx),
    assignments: extras.assignments,
  };
}

/** Detalle del SOF (E3-H4): la lectura de una solicitud más los nombres resueltos en lote. */
export function createGetRequestDetailDeps(
  tx: DbExecutor,
  extras: Pick<RequestsExtras, 'client'> & {
    readonly assignments: ApprovalAssignments;
    readonly timeline: ApprovalTimeline;
  },
): GetRequestDetailDeps {
  return {
    ...createGetRequestDeps(tx, extras),
    labels: createRequestLabels(tx, { client: extras.client }),
    timeline: extras.timeline,
  };
}

/** Vista previa de la entrega (E6-H3): la solicitud, la visibilidad y los saldos del almacén. */
export function createDeliveryPreviewDeps(
  tx: DbExecutor,
  extras: { readonly assignments: ApprovalAssignments; readonly stock: StockRecorder },
): DeliveryPreviewDeps {
  return {
    requests: createDrizzleRequestRepository(tx),
    assignments: extras.assignments,
    stock: extras.stock,
  };
}

/** Bandeja (E3-H3): consulta sobre `requests` y nombres resueltos en lote desde identity/catalog. */
export function createListRequestsDeps(
  tx: DbExecutor,
  extras: Pick<RequestsExtras, 'client' | 'clock'> & {
    readonly assignments: ApprovalAssignments;
  },
): ListRequestsDeps {
  return {
    queries: createDrizzleRequestQueryRepository(tx),
    assignments: extras.assignments,
    labels: createRequestLabels(tx, { client: extras.client }),
    clock: extras.clock,
  };
}

/**
 * Consola de plataforma (ADR-007): store sobre la conexión dueño. La entrega nunca recibe la
 * conexión; los casos de uso revisan SuperAdmin dentro de su transacción y auditan.
 */
export function createPlatformSequenceDeps(
  extras: { readonly client: ClientInfo },
  db: DbExecutor = getDbAdmin(),
): PlatformSequenceDeps {
  return { store: createDrizzleRequestsPlatformStore(db), client: extras.client };
}
