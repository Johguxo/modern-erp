// E5-H2 · Composición de notifications: el RequestNotifier encola solo ids, después del commit, y
// nunca hace fallar la acción del usuario.
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { makeCtx } from '@tests/support/ctx';
import { describe, expect, it } from 'vitest';

import type { AfterCommitTask } from '@/shared/ports/after-commit';
import type { EnqueueOptions, JobPayload, QueueName } from '@/shared/ports/job-queue';

import { createRequestNotifier } from './notifications';

function setup(enqueue?: () => Promise<string | null>) {
  const tasks: AfterCommitTask[] = [];
  const sent: { queue: QueueName; payload: JobPayload; options?: EnqueueOptions }[] = [];
  const logger = new CapturingLogger();
  const notifier = createRequestNotifier({
    afterCommit: (task) => {
      tasks.push(task);
    },
    queue: {
      enqueue: (queue, payload, options) => {
        sent.push({ queue, payload, options });
        return enqueue ? enqueue() : Promise.resolve('job-1');
      },
    },
    logger,
  });
  return { notifier, tasks, sent, logger };
}

describe('createRequestNotifier', () => {
  it('encola notifications.send-email después del commit, solo con ids y una clave por primer evento', async () => {
    const { notifier, tasks, sent } = setup();
    const ctx = makeCtx();

    notifier.notify(ctx, { requestId: 'r-1', eventIds: ['e-1', 'e-2'] });

    // Nada se encola hasta que la transacción confirma y corre la tarea.
    expect(sent).toHaveLength(0);
    expect(tasks).toHaveLength(1);
    await tasks[0]?.();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.queue).toBe('notifications.send-email');
    expect(sent[0]?.payload).toEqual({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: 'r-1',
      eventIds: ['e-1', 'e-2'],
    });
    expect(sent[0]?.options?.singletonKey).toBe('notify:e-1');
  });

  it('sin eventos no encola nada', () => {
    const { notifier, tasks } = setup();

    notifier.notify(makeCtx(), { requestId: 'r-1', eventIds: [] });

    expect(tasks).toHaveLength(0);
  });

  it('un fallo al encolar se registra como warn y no lanza', async () => {
    const { notifier, tasks, logger } = setup(() => Promise.reject(new Error('queue down')));

    notifier.notify(makeCtx(), { requestId: 'r-1', eventIds: ['e-1'] });

    await expect(tasks[0]?.()).resolves.toBeUndefined();
    expect(logger.entries.at(-1)?.level).toBe('warn');
  });
});
