// Puerto de colas. Adaptador: src/shared/adapters/pg-boss-job-queue.ts (pg-boss).
export const QUEUES = [
  'notifications.send-email',
  'approvals.reminders',
  'documents.render-pdf',
  'catalog.import',
  'inventory.import-stock',
] as const;
export type QueueName = (typeof QUEUES)[number];

/**
 * Reintentos de una cola (E5-H1). `retryLimit` es cuántas veces más se intenta tras el primer fallo;
 * el retraso es exponencial desde `retryDelaySeconds`. Una cola sin política usa la de pg-boss.
 */
export interface QueuePolicy {
  readonly retryLimit: number;
  readonly retryDelaySeconds: number;
  readonly retryBackoff: boolean;
}

export const QUEUE_POLICIES: Readonly<Partial<Record<QueueName, QueuePolicy>>> = {
  'documents.render-pdf': { retryLimit: 3, retryDelaySeconds: 30, retryBackoff: true },
  // Resend tiene límite por segundo y por día (429): se reintenta con espera creciente (E5-H2).
  'notifications.send-email': { retryLimit: 5, retryDelaySeconds: 60, retryBackoff: true },
  // El cron horario vuelve a evaluar todo en la hora siguiente: reintentar solo duplicaría trabajo (E5-H3).
  'approvals.reminders': { retryLimit: 0, retryDelaySeconds: 0, retryBackoff: false },
};

/** Debe ser serializable a JSON. Los jobs llevan su tenant: el consumidor arma el contexto con él. */
export interface JobPayload {
  readonly tenantId: string | null;
  readonly requestId?: string;
  readonly [key: string]: unknown;
}

/**
 * Deduplicación: dentro de la misma franja fija de `singletonSeconds` (alineada al reloj, no una
 * ventana móvil), solo se encola un job por clave y cola; los siguientes devuelven null. La clave
 * queda ocupada aunque el job ya haya terminado. Para "uno por día", incluye la fecha en la clave.
 */
export interface SingletonOptions {
  readonly singletonKey: string;
  readonly singletonSeconds: number;
}

export type EnqueueOptions = { readonly startAfter?: Date } & (
  SingletonOptions | { readonly singletonKey?: undefined; readonly singletonSeconds?: undefined }
);

/** Lado productor (casos de uso). */
export interface JobQueue {
  /** Devuelve el id del job, o null si se descartó por duplicado (singletonKey). */
  enqueue(queue: QueueName, payload: JobPayload, options?: EnqueueOptions): Promise<string | null>;
}

export interface Job {
  readonly id: string;
  readonly payload: JobPayload;
}

/** Procesa un job. Si lanza, el job queda como fallido (y se reintenta según la cola). */
export type JobHandler = (job: Job) => Promise<void>;

/** Lado consumidor (worker). */
export interface JobConsumer {
  work(queue: QueueName, handler: JobHandler): Promise<void>;
}
