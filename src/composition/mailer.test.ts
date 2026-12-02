// E5-H2 · El mailer compartido carga el renderer al primer envío, no al importar el módulo.
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('getMailer', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('@/env');
    vi.doUnmock('@/ui/emails/render-email');
    vi.unstubAllGlobals();
  });

  it('no carga las plantillas hasta el primer envío y las usa para el correo', async () => {
    const renderEmail = vi.fn(() =>
      Promise.resolve({ subject: 'Asunto', html: '<p>Hola</p>', text: 'Hola' }),
    );
    const factory = vi.fn(() => ({ renderEmail }));
    vi.doMock('@/ui/emails/render-email', factory);
    vi.doMock('@/env', () => ({
      getEnv: () => ({
        MAIL_FROM: 'LinkUs <notificaciones@linkus.pe>',
        MAILPIT_URL: 'http://127.0.0.1:54324',
        NODE_ENV: 'test',
        APP_URL: 'http://localhost:3000',
      }),
    }));
    const fetchMock = vi.fn(() => Promise.resolve(new Response('{"ID":"m1"}', { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);

    const { getMailer } = await import('./mailer');
    const mailer = getMailer();
    expect(factory).not.toHaveBeenCalled();

    const result = await mailer.send({
      to: ['ana@genrent.pe'],
      template: 'identity.invitation',
      data: { displayName: 'Genrent', url: 'http://localhost:3000/invitacion/t', expiresInDays: 7 },
      tenantId: null,
      locale: 'es-PE',
      timezone: 'America/Lima',
    });

    expect(factory).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ messageId: 'm1' });
    expect(getMailer()).toBe(mailer);
  });
});
