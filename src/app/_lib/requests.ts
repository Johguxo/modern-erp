// Composición de requests y approvals (E3-H1, E4-H2, ADR-008): lo que la entrega aporta a
// createRequestsDeps y a la consola. Es el único lugar que une los dos módulos: requests define los
// puertos y el motor de approvals los implementa por estructura (sin importarse entre sí).
import type { DbExecutor } from '@/db';
import {
  createPlatformSequenceDeps,
  type PlatformSequenceDeps,
  type RequestsExtras,
} from '@/modules/requests';
import { createPdfScheduler } from '@/composition/documents';
import { createRequestNotifier } from '@/composition/notifications';
import {
  approvalsExtras,
  inventoryExtras,
  readOnlyRequestsExtras as composedReadOnlyExtras,
} from '@/composition/requests';
import { getLogger } from '@/shared/adapters/pino-logger';
import { systemClock } from '@/shared/adapters/system-clock';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';
import type { JobQueue } from '@/shared/ports/job-queue';

import { getJobQueue } from './job-queue';
import type { SharedDeps } from './pipeline';

/** Extras de requests con el motor de aprobaciones conectado a la transacción `tx`. */
export function requestsExtras(
  shared: SharedDeps,
  tx: DbExecutor,
): RequestsExtras & Required<Pick<RequestsExtras, 'assignments' | 'timeline' | 'stock'>> {
  // El productor se abre al primer envío: `next build` no necesita entorno.
  const queue: JobQueue = {
    enqueue: (name, payload, options) => getJobQueue().enqueue(name, payload, options),
  };
  return {
    ...approvalsExtras(tx, { clock: shared.clock, logger: shared.logger }),
    ...inventoryExtras(tx, { client: shared.client }),
    client: shared.client,
    // El PDF del SOF aprobado se genera en el worker (E5-H1); el productor se abre al primer envío.
    pdf: createPdfScheduler({
      afterCommit: shared.afterCommit,
      queue,
    }),
    // Los correos de aprobación (E5-H2) se encolan igual, solo con ids; un fallo al encolar se
    // registra y nunca hace fallar la acción.
    notifier: createRequestNotifier({
      afterCommit: shared.afterCommit,
      queue,
      logger: shared.logger,
    }),
  };
}

/** Para lecturas desde Server Components (sin cliente HTTP real que auditar). */
export function readOnlyRequestsExtras(
  tx: DbExecutor,
): RequestsExtras & Required<Pick<RequestsExtras, 'assignments' | 'timeline' | 'stock'>> {
  return composedReadOnlyExtras(tx, { clock: systemClock, logger: getLogger() });
}

/** Secuencia SOF de un cliente en la consola: conexión dueño acotada (ADR-007). */
export function platformSequenceDeps(shared: SharedDeps): PlatformSequenceDeps {
  return createPlatformSequenceDeps({ client: shared.client });
}

/** Lectura en una página de la consola (sin auditoría). */
export function readOnlyPlatformSequenceDeps(): PlatformSequenceDeps {
  return createPlatformSequenceDeps({ client: UNKNOWN_CLIENT });
}
