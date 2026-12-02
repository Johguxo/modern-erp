// E7-H3b · runJobBatch registra (y reporta) cada fallo de job y relanza para los reintentos.
import { describe, expect, it, vi } from 'vitest';

import type { JobHandler } from '../ports/job-queue';
import type { Logger } from '../ports/logger';
import { runJobBatch } from './pg-boss-job-queue';

function fakeLogger() {
  const error = vi.fn();
  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error,
    child: () => logger,
  };
  return { logger, error };
}

const jobs = [
  { id: 'j-1', data: { tenantId: 't-1' } },
  { id: 'j-2', data: { tenantId: 't-2' } },
];

describe('runJobBatch', () => {
  it('corre los jobs en orden sin registrar errores si todo sale bien', async () => {
    const { logger, error } = fakeLogger();
    const handler = vi.fn<JobHandler>(() => Promise.resolve());

    await runJobBatch('catalog.import', jobs, handler, logger);

    expect(handler.mock.calls.map(([job]) => job.id)).toEqual(['j-1', 'j-2']);
    expect(handler).toHaveBeenCalledWith({ id: 'j-1', payload: { tenantId: 't-1' } });
    expect(error).not.toHaveBeenCalled();
  });

  it('si un handler lanza, registra con err, queue y queueJobId y relanza', async () => {
    const { logger, error } = fakeLogger();
    const boom = new Error('boom');
    const handler = vi.fn<JobHandler>(() => Promise.reject(boom));

    await expect(runJobBatch('documents.render-pdf', jobs, handler, logger)).rejects.toBe(boom);

    expect(error).toHaveBeenCalledWith(
      { err: boom, queue: 'documents.render-pdf', queueJobId: 'j-1' },
      'job failed',
    );
    // El lote se corta en el primer fallo: pg-boss reintenta el job completo.
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
