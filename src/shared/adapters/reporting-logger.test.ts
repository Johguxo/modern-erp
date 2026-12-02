// E7-H3b · El logger reporta solo `error`, con tags de lista permitida (ADR-014).
import { describe, expect, it, vi } from 'vitest';

import type { ErrorReporter } from '../ports/error-reporter';
import type { Logger } from '../ports/logger';
import { withErrorReporting } from './reporting-logger';

function fakeBase() {
  const calls: { level: string; message: string }[] = [];
  const make = (): Logger => ({
    debug: (_fields, message) => void calls.push({ level: 'debug', message }),
    info: (_fields, message) => void calls.push({ level: 'info', message }),
    warn: (_fields, message) => void calls.push({ level: 'warn', message }),
    error: (_fields, message) => void calls.push({ level: 'error', message }),
    child: () => make(),
  });
  return { base: make(), calls };
}

function fakeReporter() {
  const captureException = vi.fn();
  const captureMessage = vi.fn();
  const reporter: ErrorReporter = {
    captureException,
    captureMessage,
    flush: () => Promise.resolve(true),
  };
  return { reporter, captureException, captureMessage };
}

describe('withErrorReporting', () => {
  it('error registra y reporta la excepción con tags permitidos', () => {
    const { base, calls } = fakeBase();
    const { reporter, captureException } = fakeReporter();
    const logger = withErrorReporting(base, () => reporter);
    const err = new Error('boom');

    logger.error(
      { err, requestId: 'req-1', queue: 'catalog.import', statusCode: 502 },
      'job failed',
    );

    expect(calls).toEqual([{ level: 'error', message: 'job failed' }]);
    expect(captureException).toHaveBeenCalledWith(err, {
      tags: { requestId: 'req-1', queue: 'catalog.import', statusCode: '502' },
      logMessage: 'job failed',
    });
  });

  it('sin err reporta el mensaje', () => {
    const { base } = fakeBase();
    const { reporter, captureMessage, captureException } = fakeReporter();
    withErrorReporting(base, () => reporter).error(
      { template: 'invitation' },
      'mailer not configured',
    );
    expect(captureException).not.toHaveBeenCalled();
    expect(captureMessage).toHaveBeenCalledWith('mailer not configured', {
      tags: { template: 'invitation' },
      logMessage: 'mailer not configured',
    });
  });

  it('warn, info y debug no reportan', () => {
    const { base, calls } = fakeBase();
    const { reporter, captureException, captureMessage } = fakeReporter();
    const logger = withErrorReporting(base, () => reporter);
    logger.warn({ err: new Error('x') }, 'w');
    logger.info({}, 'i');
    logger.debug({}, 'd');
    expect(calls.map((c) => c.level)).toEqual(['warn', 'info', 'debug']);
    expect(captureException).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('nunca envía userId, correos ni campos fuera de la lista como tags', () => {
    const { base } = fakeBase();
    const { reporter, captureException } = fakeReporter();
    withErrorReporting(base, () => reporter).error(
      { err: new Error('x'), userId: 'u-1', email: 'a@b.com', authUserId: 'x', tenantId: 't-1' },
      'm',
    );
    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { tenantId: 't-1' },
      logMessage: 'm',
    });
  });

  it('child acumula los bindings como tags y deja los campos del log mandar', () => {
    const { base } = fakeBase();
    const { reporter, captureMessage } = fakeReporter();
    const logger = withErrorReporting(base, () => reporter)
      .child({ process: 'worker', queue: 'a', userId: 'u-1' })
      .child({ tenantId: 't-1' });
    logger.error({ queue: 'b' }, 'm');
    expect(captureMessage).toHaveBeenCalledWith('m', {
      tags: { process: 'worker', queue: 'b', tenantId: 't-1' },
      logMessage: 'm',
    });
  });

  it('un reporter que lanza no rompe el log', () => {
    const { base, calls } = fakeBase();
    const logger = withErrorReporting(base, () => {
      throw new Error('reporter down');
    });
    expect(() => logger.error({ err: new Error('x') }, 'm')).not.toThrow();
    expect(calls).toHaveLength(1);
  });
});
