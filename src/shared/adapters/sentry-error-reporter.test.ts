// E7-H3b · Adaptador Sentry con DSN falso y transporte en memoria: sin red (ADR-014).
import { afterEach, describe, expect, it } from 'vitest';

import { ConflictError } from '../errors';
import { createSentryErrorReporter, type SentryErrorReporter } from './sentry-error-reporter';

const SECRET = 'super-secret-value-123456';
const DSN = 'https://public@o0.ingest.sentry.io/0';

interface EventPayload {
  tags?: Record<string, string>;
  environment?: string;
  release?: string;
  user?: unknown;
  breadcrumbs?: unknown;
  exception?: { values?: { type?: string; value?: string }[] };
  message?: string;
  extra?: Record<string, unknown>;
}

function memoryTransport() {
  const events: EventPayload[] = [];
  const transport = () => ({
    send: (envelope: unknown) => {
      const items = (envelope as [unknown, [{ type?: string }, EventPayload][]])[1];
      for (const [header, payload] of items) {
        if (header.type === 'event') events.push(payload);
      }
      return Promise.resolve({ statusCode: 200 });
    },
    flush: () => Promise.resolve(true),
  });
  return { events, transport };
}

let active: SentryErrorReporter | undefined;

function create(service: 'web' | 'worker' = 'web') {
  const memory = memoryTransport();
  active = createSentryErrorReporter({
    dsn: DSN,
    service,
    environment: 'staging',
    release: 'abc123',
    secrets: [SECRET],
    transport: memory.transport,
  });
  return { reporter: active, events: memory.events };
}

afterEach(async () => {
  await active?.close(100);
  active = undefined;
});

describe('createSentryErrorReporter', () => {
  it('no registra el hook ESM de import-in-the-middle ni envía server_name', async () => {
    const hook = globalThis as { _sentryEsmLoaderHookRegistered?: boolean };
    delete hook._sentryEsmLoaderHookRegistered;
    const { reporter, events } = create();
    expect(hook._sentryEsmLoaderHookRegistered).toBeUndefined();
    reporter.captureException(new Error('boom'));
    await reporter.flush(500);
    expect(events[0]).not.toHaveProperty('server_name');
  });

  it('envía el error con tags, environment y release', async () => {
    const { reporter, events } = create('worker');
    reporter.captureException(new Error('boom'), {
      tags: { queue: 'catalog.import', tenantId: 't-1' },
      logMessage: 'import job failed',
    });
    await reporter.flush(100);

    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event?.exception?.values?.[0]).toMatchObject({ type: 'Error', value: 'boom' });
    expect(event?.tags).toMatchObject({
      service: 'worker',
      queue: 'catalog.import',
      tenantId: 't-1',
    });
    expect(event?.environment).toBe('staging');
    expect(event?.release).toBe('abc123');
    expect(event?.extra).toMatchObject({ logMessage: 'import job failed' });
  });

  it('captureMessage envía un mensaje de error', async () => {
    const { reporter, events } = create();
    reporter.captureMessage('mailer not configured', { tags: { template: 'invitation' } });
    await reporter.flush(100);
    expect(events[0]?.message).toBe('mailer not configured');
    expect(events[0]?.tags).toMatchObject({ service: 'web', template: 'invitation' });
  });

  it('no envía los DomainError (ConflictError no genera evento)', async () => {
    const { reporter, events } = create();
    reporter.captureException(new ConflictError({ reason: 'stale_version' }));
    await reporter.flush(100);
    expect(events).toHaveLength(0);
  });

  it('no envía secretos, usuario ni breadcrumbs', async () => {
    const { reporter, events } = create();
    reporter.captureException(new Error(`falló ${SECRET} para ana@genrent.pe`), {
      tags: { requestId: 'req-12345678' },
    });
    await reporter.flush(100);
    const json = JSON.stringify(events);
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain('ana@genrent.pe');
    expect(events[0]?.user).toBeUndefined();
    expect(events[0]?.breadcrumbs).toBeUndefined();
  });

  it('deduplica el mismo error capturado dos veces seguidas', async () => {
    const { reporter, events } = create();
    const error = new Error('mismo');
    reporter.captureException(error);
    reporter.captureException(error);
    await reporter.flush(100);
    expect(events).toHaveLength(1);
  });
});
