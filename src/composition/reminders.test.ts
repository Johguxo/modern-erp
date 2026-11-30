// E5-H3 · El encolado del correo de un recordatorio: solo ids, clave por evento y un fallo se
// registra como warn sin lanzar.
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { describe, expect, it, vi } from 'vitest';

import type { JobQueue } from '@/shared/ports/job-queue';

import { createReminderNotifier } from './reminders';

const TENANT = '11111111-1111-4111-8111-111111111111';
const reminder = { eventId: 'ev-1', requestId: 'req-1', recipientIds: ['u1', 'u2'] };

describe('createReminderNotifier', () => {
  it('encola notifications.send-email con el primer destinatario y la clave notify:{evento}', async () => {
    const enqueue = vi.fn<JobQueue['enqueue']>(() => Promise.resolve('job-1'));
    const notify = createReminderNotifier({ queue: { enqueue }, logger: new CapturingLogger() });

    await notify(TENANT, reminder);

    expect(enqueue).toHaveBeenCalledWith(
      'notifications.send-email',
      { tenantId: TENANT, userId: 'u1', requestId: 'req-1', eventIds: ['ev-1'] },
      { singletonKey: 'notify:ev-1', singletonSeconds: 3600 },
    );
  });

  it('si encolar falla, registra un warn y no lanza', async () => {
    const logger = new CapturingLogger();
    const notify = createReminderNotifier({
      queue: { enqueue: () => Promise.reject(new Error('queue down')) },
      logger,
    });

    await expect(notify(TENANT, reminder)).resolves.toBeUndefined();

    expect(logger.entries.map((entry) => entry.level)).toEqual(['warn']);
  });

  it('sin destinatarios no encola nada', async () => {
    const enqueue = vi.fn<JobQueue['enqueue']>(() => Promise.resolve('job-1'));
    const notify = createReminderNotifier({ queue: { enqueue }, logger: new CapturingLogger() });

    await notify(TENANT, { ...reminder, recipientIds: [] });

    expect(enqueue).not.toHaveBeenCalled();
  });
});
