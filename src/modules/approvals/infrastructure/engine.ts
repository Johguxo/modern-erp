// Motor de aprobaciones sobre la transacción de withTenant (E4-H2). Implementa por estructura los
// puertos que requests define (ApprovalStarter, ApprovalCanceller, ApprovalDecider,
// ApprovalCorrector, ApprovalDeliveryLog y ApprovalAssignments): approvals no importa requests, y solo
// src/app/_lib/requests.ts une los dos módulos (ADR-008).
import type { DbExecutor } from '@/db';
import type { Ctx } from '@/shared/context';
import type { Clock } from '@/shared/ports/clock';
import type { Logger } from '@/shared/ports/logger';

import { cancelApproval, type CancelApprovalInput } from '../application/cancel-approval';
import {
  createApprovalTimeline,
  type ApprovalTimelineView,
} from '../application/approval-timeline';
import {
  createApprovalAssignments,
  type ApprovalAssignmentsView,
} from '../application/approval-queries';
import {
  readTolerance,
  recordCorrection,
  type RecordCorrectionInput,
  type RecordCorrectionOutput,
} from '../application/correct-approval';
import { recordDelivery, type RecordDeliveryInput } from '../application/record-delivery';
import {
  decideApproval,
  type DecideApprovalInput,
  type DecideApprovalOutput,
} from '../application/decide-approval-step';
import type { ApprovalEngineDeps, ApprovalEventLog } from '../application/ports';
import {
  startApproval,
  type StartApprovalInput,
  type StartApprovalOutput,
} from '../application/start-approval';

import { createApproverDirectory } from './approver-directory';
import { createDrizzleApprovalQueries } from './drizzle-approval-queries';
import { createDrizzleEventLog } from './drizzle-event-log';
import { createDrizzleInstanceRepository } from './drizzle-instance-repository';
import { createDrizzlePolicyRepository } from './drizzle-policy-repository';

export interface ApprovalEngine {
  readonly starter: {
    start(ctx: Ctx, input: StartApprovalInput): Promise<StartApprovalOutput>;
  };
  readonly canceller: { cancel(ctx: Ctx, input: CancelApprovalInput): Promise<void> };
  readonly decider: {
    decide(ctx: Ctx, input: DecideApprovalInput): Promise<DecideApprovalOutput>;
  };
  /** Corrección de una línea (E4-H4): la tolerancia de la política y el registro de la corrección. */
  readonly corrector: {
    tolerance(
      ctx: Ctx,
      input: { readonly requestId: string },
    ): Promise<{ readonly tolerancePct: string }>;
    record(ctx: Ctx, input: RecordCorrectionInput): Promise<RecordCorrectionOutput>;
  };
  /** Evento `delivered` de la entrega de un SOF (E6-H3). */
  readonly delivery: {
    recordDelivered(ctx: Ctx, input: RecordDeliveryInput): Promise<{ readonly eventId: string }>;
  };
  readonly assignments: ApprovalAssignmentsView;
  readonly timeline: ApprovalTimelineView;
  /** Lector de eventos por id (E5-H2): el worker arma los avisos con ellos. */
  readonly events: Pick<ApprovalEventLog, 'eventsOf'>;
}

export interface ApprovalEngineExtras {
  readonly clock: Clock;
  readonly logger: Logger;
}

export function createApprovalEngine(db: DbExecutor, extras: ApprovalEngineExtras): ApprovalEngine {
  const deps: ApprovalEngineDeps = {
    policies: createDrizzlePolicyRepository(db),
    directory: createApproverDirectory(db),
    instances: createDrizzleInstanceRepository(db),
    events: createDrizzleEventLog(db),
    clock: extras.clock,
    logger: extras.logger,
  };
  const queries = createDrizzleApprovalQueries(db);
  return {
    starter: { start: (ctx, input) => startApproval(ctx, input, deps) },
    canceller: { cancel: (ctx, input) => cancelApproval(ctx, input, deps) },
    decider: { decide: (ctx, input) => decideApproval(ctx, input, deps) },
    corrector: {
      tolerance: (ctx, input) => readTolerance(ctx, input, deps),
      record: (ctx, input) => recordCorrection(ctx, input, deps),
    },
    delivery: { recordDelivered: (ctx, input) => recordDelivery(ctx, input, deps) },
    assignments: createApprovalAssignments(queries),
    timeline: createApprovalTimeline(queries),
    events: {
      eventsOf: (tenantId, requestId, ids) => deps.events.eventsOf(tenantId, requestId, ids),
    },
  };
}
