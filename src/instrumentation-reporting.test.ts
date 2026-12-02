// E7-H3b · register() activa el reporte de errores y onRequestError lo alimenta (ADR-014).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConflictError } from './shared/errors';

const { initErrorReporting, getLogger, logError } = vi.hoisted(() => ({
  initErrorReporting: vi.fn(() => Promise.resolve()),
  getLogger: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('./shared/adapters/error-reporting', () => ({ initErrorReporting }));
vi.mock('./shared/adapters/pino-logger', () => ({ getLogger }));

beforeEach(() => {
  vi.resetModules();
  initErrorReporting.mockClear();
  logError.mockClear();
  getLogger.mockReset();
  getLogger.mockReturnValue({ error: logError });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('register()', () => {
  it('inicializa el reporte de la web en runtime nodejs', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    const { register } = await import('./instrumentation');
    await register();
    expect(initErrorReporting).toHaveBeenCalledWith('web');
  });

  it('no inicializa durante `next build`', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    const { register } = await import('./instrumentation');
    await register();
    expect(initErrorReporting).not.toHaveBeenCalled();
  });

  it('no inicializa en el runtime edge', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    const { register } = await import('./instrumentation');
    await register();
    expect(initErrorReporting).not.toHaveBeenCalled();
  });
});

describe('onRequestError()', () => {
  const request = { path: '/solicitudes/abc?token=zzz', method: 'GET', headers: {} };
  const context = {
    routerKind: 'App Router',
    routePath: '/solicitudes/[id]',
    routeType: 'render',
    revalidateReason: undefined,
  } as const;

  it('registra el error con la plantilla de la ruta y el digest, no la ruta real', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    const { onRequestError } = await import('./instrumentation');
    const error = Object.assign(new Error('boom'), { digest: '1234567890' });

    await onRequestError(error, request, context);

    expect(logError).toHaveBeenCalledTimes(1);
    const [fields, message] = logError.mock.calls[0] as [Record<string, unknown>, string];
    expect(message).toBe('unhandled request error');
    expect(fields).toEqual({
      err: error,
      routePath: '/solicitudes/[id]',
      routeType: 'render',
      digest: '1234567890',
    });
    expect(JSON.stringify(fields)).not.toContain('token=zzz');
  });

  it.each(['NEXT_REDIRECT;replace;/login;307;', 'NEXT_HTTP_ERROR_FALLBACK;404', 'NEXT_NOT_FOUND'])(
    'ignora el digest de control %s',
    async (digest) => {
      vi.stubEnv('NEXT_RUNTIME', 'nodejs');
      const { onRequestError } = await import('./instrumentation');
      await onRequestError(Object.assign(new Error('x'), { digest }), request, context);
      expect(logError).not.toHaveBeenCalled();
    },
  );

  it('ignora los DomainError', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    const { onRequestError } = await import('./instrumentation');
    await onRequestError(new ConflictError(), request, context);
    expect(logError).not.toHaveBeenCalled();
  });

  it('nunca lanza, aunque el logger falle', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    getLogger.mockImplementation(() => {
      throw new Error('sin entorno');
    });
    const { onRequestError } = await import('./instrumentation');
    await expect(onRequestError(new Error('x'), request, context)).resolves.toBeUndefined();
  });

  it('no hace nada en el runtime edge', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    const { onRequestError } = await import('./instrumentation');
    await onRequestError(new Error('x'), request, context);
    expect(logError).not.toHaveBeenCalled();
  });
});
