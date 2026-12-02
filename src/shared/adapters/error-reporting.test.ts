// E7-H3b · Estado global del reporte: sin DSN no hay init ni red; con DSN falso se activa.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { noopErrorReporter, type ErrorReporter } from '../ports/error-reporter';
import { getErrorReporter, initErrorReporting, setErrorReporter } from './error-reporting';

const SECRET = 'super-secret-value-123456';
const fake = (): ErrorReporter => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  flush: vi.fn(() => Promise.resolve(true)),
});

afterEach(() => setErrorReporter(undefined));

describe('initErrorReporting', () => {
  it('sin DSN no crea el adaptador y deja el reporte vacío', async () => {
    const factory = vi.fn();
    const reporter = await initErrorReporting('web', { source: {}, factory });
    expect(factory).not.toHaveBeenCalled();
    expect(reporter).toBe(noopErrorReporter);
    expect(getErrorReporter()).toBe(noopErrorReporter);
  });

  it('un DSN en blanco cuenta como ausente', async () => {
    const factory = vi.fn();
    await initErrorReporting('web', { source: { SENTRY_DSN: '   ' }, factory });
    expect(factory).not.toHaveBeenCalled();
  });

  it('con DSN crea el adaptador con service, environment, release y secretos', async () => {
    const created = fake();
    const factory = vi.fn(() => created);
    const reporter = await initErrorReporting('worker', {
      source: {
        SENTRY_DSN: 'https://public@o0.ingest.sentry.io/0',
        RAILWAY_ENVIRONMENT_NAME: 'production',
        RAILWAY_GIT_COMMIT_SHA: 'deadbeef',
        SESSION_SECRET: SECRET,
      },
      factory,
    });
    expect(reporter).toBe(created);
    expect(getErrorReporter()).toBe(created);
    expect(factory).toHaveBeenCalledWith(
      expect.objectContaining({
        service: 'worker',
        environment: 'production',
        release: 'deadbeef',
        dsn: 'https://public@o0.ingest.sentry.io/0',
        secrets: expect.arrayContaining([SECRET]) as string[],
      }),
    );
  });

  it('si el entorno es inválido, sale en silencio sin reporte ni stderr', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const saved = process.env;
    process.env = { NODE_ENV: 'test' };
    try {
      const factory = vi.fn();
      const reporter = await initErrorReporting('worker', { factory });
      expect(reporter).toBe(noopErrorReporter);
      expect(factory).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    } finally {
      process.env = saved;
      write.mockRestore();
    }
  });

  it('si el adaptador lanza, no lanza y sigue sin reporte', async () => {
    const reporter = await initErrorReporting('web', {
      source: { SENTRY_DSN: 'https://public@o0.ingest.sentry.io/0' },
      factory: () => {
        throw new Error('init failed');
      },
    });
    expect(reporter).toBe(noopErrorReporter);
  });
});
