// E7-H3b · Depuración de eventos de error (ADR-014): nada sensible sale hacia Sentry.
import type { ErrorEvent } from '@sentry/node';
import { describe, expect, it } from 'vitest';

import { ConflictError, NotFoundError } from '../errors';
import {
  collectSecrets,
  createBeforeSend,
  isDomainErrorChain,
  redactDeep,
  redactText,
  REDACTED,
  scrubEvent,
  stripUrlQuery,
} from './error-scrub';

const SECRET = 'super-secret-value-123456';

describe('redactText', () => {
  it('redacta secretos literales del entorno', () => {
    expect(redactText(`fallo con ${SECRET} dentro`, [SECRET])).toBe(`fallo con ${REDACTED} dentro`);
  });

  it('ignora secretos demasiado cortos (evita redactar palabras comunes)', () => {
    expect(redactText('valor abc', ['abc'])).toBe('valor abc');
  });

  it('redacta Bearer, JWT y PEM', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.c2lnbmF0dXJl';
    expect(redactText('Authorization: Bearer abc.def-123')).not.toContain('abc.def-123');
    expect(redactText(`token ${jwt}`)).not.toContain(jwt);
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----';
    expect(redactText(`clave ${pem} fin`)).toBe(`clave ${REDACTED} fin`);
  });

  it('redacta la contraseña de una URL postgres://', () => {
    const out = redactText('connect postgres://app_user.ref:p%40ss-word-1@host.pooler.com:6543/db');
    expect(out).not.toContain('p%40ss-word-1');
    expect(out).toContain('postgres://app_user.ref:[redacted]@host.pooler.com:6543/db');
  });

  it('quita la query de las URL', () => {
    expect(redactText('GET https://app.test/reset?token=abc&x=1 failed')).toBe(
      'GET https://app.test/reset failed',
    );
  });

  it('quita la query de rutas relativas', () => {
    expect(redactText('GET /auth/callback?code=abc123&state=x failed')).toBe(
      'GET /auth/callback failed',
    );
    expect(redactText('/auth/callback?code=abc123')).toBe('/auth/callback');
    expect(redactText('redirect (/reset?token=zzz)')).toBe('redirect (/reset)');
  });

  it('quita los params de Drizzle', () => {
    const message = 'Failed query: select "id" from "users" where "email" = $1\nparams: a@b.com,1';
    expect(redactText(message)).toBe('Failed query: select "id" from "users" where "email" = $1');
  });

  it('redacta correos', () => {
    expect(redactText('usuario ana.perez+x@genrent.pe no existe')).toBe(
      `usuario ${REDACTED} no existe`,
    );
  });
});

describe('redactDeep', () => {
  it('redacta claves sensibles y textos anidados', () => {
    const out = redactDeep({
      password: 'x',
      nested: { apiKey: 'k', Authorization: 'Bearer zzz', note: 'ok' },
      list: [{ email: 'a@b.com' }, 'ok'],
    });
    expect(out).toEqual({
      password: REDACTED,
      nested: { apiKey: REDACTED, Authorization: REDACTED, note: 'ok' },
      list: [{ email: REDACTED }, 'ok'],
    });
    expect(redactDeep({ note: `mira ${SECRET}` }, [SECRET])).toEqual({
      note: `mira ${REDACTED}`,
    });
  });

  it('tolera ciclos y profundidad excesiva', () => {
    const a: Record<string, unknown> = { name: 'a' };
    a.self = a;
    expect(redactDeep(a)).toEqual({ name: 'a', self: '[circular]' });
    let deep: unknown = 'fin';
    for (let i = 0; i < 20; i += 1) deep = { next: deep };
    expect(JSON.stringify(redactDeep(deep))).toContain('[truncated]');
  });
});

describe('stripUrlQuery', () => {
  it('quita query y fragmento', () => {
    expect(stripUrlQuery('https://a.test/p?x=1#h')).toBe('https://a.test/p');
    expect(stripUrlQuery('https://a.test/p')).toBe('https://a.test/p');
  });
});

describe('collectSecrets', () => {
  it('toma valores de claves sensibles y la contraseña de las URL de base', () => {
    const secrets = collectSecrets({
      SESSION_SECRET: SECRET,
      DATABASE_URL: 'postgres://u:db-password-xyz@h:5432/d',
      APP_URL: 'https://app.test',
      SHORT_KEY: 'abc',
      NUMERIC_KEY: 12345678901,
    });
    expect(secrets).toContain(SECRET);
    expect(secrets).toContain('db-password-xyz');
    expect(secrets).not.toContain('https://app.test');
    expect(secrets).not.toContain('abc');
  });

  it('decodifica la cuenta de servicio de GCP y toma su clave privada', () => {
    const key = JSON.stringify({
      private_key: '-----BEGIN PRIVATE KEY-----' + String.fromCharCode(10) + 'abcdef123456',
      private_key_id: 'key-id-123456',
      client_email: 'sa@p.iam.gserviceaccount.com',
    });
    const b64 = Buffer.from(key).toString('base64');
    const secrets = collectSecrets({ GCP_SERVICE_ACCOUNT_KEY_B64: b64 });
    expect(secrets).toContain(b64);
    expect(secrets).toContain('key-id-123456');
    expect(secrets.some((s) => s.includes('abcdef123456'))).toBe(true);
  });

  it('no lanza si la cuenta de servicio no decodifica', () => {
    expect(() =>
      collectSecrets({ GCP_SERVICE_ACCOUNT_KEY_B64: 'no-es-json-base64!!' }),
    ).not.toThrow();
    const b64 = Buffer.from('solo texto, no JSON').toString('base64');
    expect(collectSecrets({ GCP_SERVICE_ACCOUNT_KEY_B64: b64 })).toEqual([b64]);
  });
});

describe('isDomainErrorChain', () => {
  it('detecta un DomainError directo o dentro de la cadena cause', () => {
    expect(isDomainErrorChain(new NotFoundError())).toBe(true);
    expect(isDomainErrorChain(new Error('x', { cause: new ConflictError() }))).toBe(true);
    expect(isDomainErrorChain(new Error('x', { cause: new Error('y') }))).toBe(false);
    expect(isDomainErrorChain('texto')).toBe(false);
    expect(isDomainErrorChain(undefined)).toBe(false);
  });

  it('tolera ciclos en cause', () => {
    const a = new Error('a');
    const b = new Error('b', { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(isDomainErrorChain(a)).toBe(false);
  });
});

function sampleEvent(): ErrorEvent {
  return {
    type: undefined,
    message: `falló para ana@genrent.pe con ${SECRET}`,
    user: { id: 'u-1', email: 'ana@genrent.pe', ip_address: '1.2.3.4' },
    breadcrumbs: [{ message: 'select * from users' }],
    request: {
      method: 'POST',
      url: 'https://app.test/solicitudes/abc?token=zzz',
      headers: { cookie: 'sb=1', authorization: 'Bearer x' },
      cookies: { sb: '1' },
      data: { password: 'p' },
      query_string: 'token=zzz',
    },
    tags: { service: 'web', requestId: 'req-12345678' },
    extra: { logMessage: 'unexpected error', password: 'p', note: `x ${SECRET}` },
    contexts: { runtime: { name: 'node' } },
    exception: {
      values: [
        {
          type: 'Error',
          value: `Failed query\nparams: ana@genrent.pe,${SECRET}`,
          stacktrace: {
            frames: [{ filename: 'x.js', function: 'f', lineno: 1, vars: { password: 'p' } }],
          },
          mechanism: { type: 'generic', handled: true, data: { token: 't' } },
        },
      ],
    },
  };
}

describe('scrubEvent', () => {
  it('quita usuario, breadcrumbs, cookies, headers, body, query y variables locales', () => {
    const out = scrubEvent(sampleEvent(), undefined, [SECRET]);
    expect(out).not.toBeNull();
    expect(out?.user).toBeUndefined();
    expect(out?.breadcrumbs).toBeUndefined();
    expect(out?.request).toEqual({ method: 'POST', url: 'https://app.test/solicitudes/abc' });
    expect(out?.exception?.values?.[0]?.stacktrace?.frames?.[0]).not.toHaveProperty('vars');
    expect(out?.tags).toEqual({ service: 'web', requestId: 'req-12345678' });
    expect(out?.extra).toMatchObject({ logMessage: 'unexpected error', password: REDACTED });
  });

  it('no deja secretos ni correos en el evento serializado', () => {
    const json = JSON.stringify(scrubEvent(sampleEvent(), undefined, [SECRET]));
    for (const leaked of [SECRET, 'ana@genrent.pe', 'token=zzz', 'Bearer x', '1.2.3.4']) {
      expect(json).not.toContain(leaked);
    }
  });

  it('descarta los DomainError (también dentro de cause)', () => {
    expect(scrubEvent(sampleEvent(), { originalException: new NotFoundError() }, [])).toBeNull();
    const wrapped = new Error('x', { cause: new ConflictError() });
    expect(scrubEvent(sampleEvent(), { originalException: wrapped }, [])).toBeNull();
    expect(scrubEvent(sampleEvent(), { originalException: new Error('real') }, [])).not.toBeNull();
  });

  it('no modifica el evento original', () => {
    const event = sampleEvent();
    scrubEvent(event, undefined, [SECRET]);
    expect(event.user).toBeDefined();
    expect(event.request?.url).toContain('token=zzz');
  });

  it('createBeforeSend aplica la misma depuración', () => {
    const beforeSend = createBeforeSend([SECRET]);
    expect(beforeSend(sampleEvent(), { originalException: new NotFoundError() })).toBeNull();
    expect(JSON.stringify(beforeSend(sampleEvent(), {}))).not.toContain(SECRET);
  });
});
