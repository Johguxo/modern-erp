// Ciclo de vida del worker (ADR-001 regla 8), separado de src/worker.ts para poder probarlo.
// Crea las colas y registra los consumidores de cada historia (hoy `catalog.import`, E2-H3,
// `inventory.import-stock`, E6-H2, `documents.render-pdf`, E5-H1, `notifications.send-email`, E5-H2, y `approvals.reminders`, E5-H3,
// con su cron horario). Una cola sin consumidor real no se registra: un consumidor vacío daría por hechos jobs
// reales.
import { generateSofPdfDeps } from './composition/documents';
import { sendNotificationsDeps } from './composition/notifications';
import { createRemindersJob } from './composition/reminders';
import { closeDatabases } from './db/admin';
import { getEnv } from './env';
import { createImportJobHandler } from './modules/catalog';
import { createRenderPdfJobHandler } from './modules/documents';
import { createStockImportJobHandler } from './modules/inventory';
import { createSendNotificationsJobHandler } from './modules/notifications';
import { createPgBossRuntime, type JobRuntime } from './shared/adapters/pg-boss-job-queue';
import { getLogger } from './shared/adapters/pino-logger';
import { systemClock } from './shared/adapters/system-clock';
import { QUEUES } from './shared/ports/job-queue';

/** Cron del job de recordatorios: al inicio de cada hora, en UTC (las franjas son horarias). */
const REMINDERS_CRON = '0 * * * *';

export interface RunningWorker {
  readonly runtime: JobRuntime;
  /** Idempotente: la segunda llamada no hace nada. */
  stop(): Promise<void>;
}

export async function startWorker(
  options: { schema?: string; applicationName?: string } = {},
): Promise<RunningWorker> {
  const env = getEnv();
  const logger = getLogger().child({ process: 'worker' });
  const runtime = createPgBossRuntime({
    connectionString: env.DATABASE_URL_ADMIN,
    schema: options.schema,
    applicationName: options.applicationName,
    logger,
  });

  await runtime.start();
  await runtime.ensureQueues(QUEUES);
  await runtime.work('catalog.import', createImportJobHandler({ logger }));
  await runtime.work('inventory.import-stock', createStockImportJobHandler({ logger }));
  await runtime.work(
    'documents.render-pdf',
    createRenderPdfJobHandler({
      logger,
      deps: (tx) => generateSofPdfDeps(tx, { clock: systemClock, logger }),
    }),
  );
  await runtime.work(
    'notifications.send-email',
    createSendNotificationsJobHandler({
      logger,
      deps: (tx) => sendNotificationsDeps(tx, { clock: systemClock, logger }),
    }),
  );
  await runtime.work(
    'approvals.reminders',
    createRemindersJob({ clock: systemClock, logger, queue: runtime.queue }),
  );
  // Cada hora en punto (UTC). Va después de ensureQueues: pg-boss exige que la cola exista.
  await runtime.schedule('approvals.reminders', REMINDERS_CRON, { tenantId: null });
  logger.info({ queues: QUEUES }, 'worker started');

  let stopping: Promise<void> | undefined;
  return {
    runtime,
    stop: () => {
      stopping ??= (async () => {
        await runtime.stop();
        await closeDatabases();
        logger.info({}, 'worker stopped');
      })();
      return stopping;
    },
  };
}
