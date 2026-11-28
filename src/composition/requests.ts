// Composición de requests con approvals (E3-H1, E4-H2, ADR-008), compartida entre la web, el worker
// y la composición de documents. requests define los puertos y el motor de approvals los implementa
// por estructura (sin importarse entre sí); aquí se unen. Recibe clock y logger en vez de usar los
// globales: así la misma composición sirve a los tres procesos. Sin PdfScheduler: lo conecta la
// escritura de la web (src/app/_lib/requests.ts).
import type { DbExecutor } from '@/db';
import { createApprovalEngine } from '@/modules/approvals';
import type { RequestsExtras } from '@/modules/requests';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';
import type { Clock } from '@/shared/ports/clock';
import type { Logger } from '@/shared/ports/logger';

export type ApprovalsExtras = Omit<RequestsExtras, 'client' | 'pdf'> &
  Required<Pick<RequestsExtras, 'assignments' | 'timeline'>>;

/** Las piezas de requests que implementa el motor de aprobaciones, sobre la transacción `tx`. */
export function approvalsExtras(
  tx: DbExecutor,
  shared: { readonly clock: Clock; readonly logger: Logger },
): ApprovalsExtras {
  const engine = createApprovalEngine(tx, { clock: shared.clock, logger: shared.logger });
  return {
    clock: shared.clock,
    approvals: engine.starter,
    canceller: engine.canceller,
    assignments: engine.assignments,
    decider: engine.decider,
    corrector: engine.corrector,
    timeline: engine.timeline,
  };
}

/** Para lecturas (Server Components, el worker): sin cliente HTTP real que auditar. */
export function readOnlyRequestsExtras(
  tx: DbExecutor,
  shared: { readonly clock: Clock; readonly logger: Logger },
): RequestsExtras & Required<Pick<RequestsExtras, 'assignments' | 'timeline'>> {
  return { client: UNKNOWN_CLIENT, ...approvalsExtras(tx, shared) };
}
