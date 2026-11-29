// Adaptadores del puerto Mailer (E1-H3, E5-H2): Resend en producción (HTML y texto), Mailpit en
// local (API HTTP de Supabase local) y, sin ninguno configurado, uno que registra un error y falla.
// La plantilla se convierte en asunto, HTML y texto con el MailRenderer que recibe la fábrica.
// Los fallos son MailSendError con `retryable` (429, 5xx o sin código → sí; otros 4xx → no).
import { Resend } from 'resend';

import type { Logger } from '../ports/logger';
import { MailSendError, type Mailer, type MailMessage, type MailRenderer } from '../ports/mailer';

export interface MailAddress {
  readonly email: string;
  readonly name: string;
}

/** `"Nombre <correo>"` (formato de MAIL_FROM, validado en env.ts) → nombre y correo. */
export function parseMailFrom(value: string): MailAddress {
  const match = /^(.*)<([^<>\s@]+@[^<>\s@]+)>$/.exec(value.trim());
  if (!match?.[2]) throw new Error('MAIL_FROM debe tener el formato "Nombre <correo>".');
  return { name: (match[1] ?? '').trim().replace(/^"|"$/g, ''), email: match[2] };
}

export interface MailerConfig {
  readonly from: string;
  readonly resendApiKey?: string;
  readonly mailpitUrl?: string;
  /** NODE_ENV === 'production': Mailpit solo se usa si además APP_URL es local. */
  readonly production?: boolean;
  /** APP_URL; en producción, Mailpit solo vale para un build local (E2E), nunca desplegado. */
  readonly appUrl?: string;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function isLocalUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const { hostname } = new URL(value);
    return LOCAL_HOSTS.has(hostname) || hostname.endsWith('.localhost');
  } catch {
    return false;
  }
}

/**
 * Mailpit atrapa los correos en local: en un despliegue de producción los correos reales se
 * perderían ahí. En producción se ignora MAILPIT_URL salvo en un build local (APP_URL local).
 */
export function mailpitAllowed(config: MailerConfig): boolean {
  return !config.production || isLocalUrl(config.appUrl);
}

/** Un fallo de plantilla no se arregla reintentando; el error no lleva datos del mensaje. */
async function renderMessage(render: MailRenderer, message: MailMessage) {
  try {
    return await render(message);
  } catch (cause) {
    throw new MailSendError('Mail render failed', { retryable: false, cause });
  }
}

export interface MailerDeps {
  readonly render: MailRenderer;
  readonly logger: Logger;
  /** Inyectable para pruebas. */
  readonly fetch?: typeof fetch;
}

export function createResendMailer(
  config: { apiKey: string; from: string },
  deps: MailerDeps,
): Mailer {
  const resend = new Resend(config.apiKey);
  return {
    async send(message) {
      const { subject, html, text } = await renderMessage(deps.render, message);
      let result: Awaited<ReturnType<typeof resend.emails.send>>;
      try {
        result = await resend.emails.send(
          { from: config.from, to: [...message.to], subject, html, text },
          message.idempotencyKey ? { idempotencyKey: message.idempotencyKey } : undefined,
        );
      } catch (error) {
        // Sin respuesta de Resend (red, tiempo agotado): se puede reintentar.
        throw new MailSendError('Resend send failed', { cause: error });
      }
      const { data, error } = result;
      if (error || !data) {
        const statusCode = error.statusCode ?? null;
        // 409: una petición idéntica sigue en curso (se reintenta); si la clave se reusó con otro
        // cuerpo, repetirla falla igual.
        const retryable =
          statusCode === 409 ? error.name === 'concurrent_idempotent_requests' : undefined;
        throw new MailSendError('Resend send failed', { statusCode, retryable, cause: error });
      }
      return { messageId: data.id };
    },
  };
}

export function createMailpitMailer(
  config: { url: string; from: string },
  deps: MailerDeps,
): Mailer {
  const from = parseMailFrom(config.from);
  const doFetch = deps.fetch ?? fetch;
  const endpoint = new URL('/api/v1/send', config.url).toString();
  return {
    async send(message: MailMessage) {
      const { subject, html, text } = await renderMessage(deps.render, message);
      let response: Response;
      try {
        response = await doFetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            From: { Email: from.email, Name: from.name },
            To: message.to.map((email) => ({ Email: email })),
            Subject: subject,
            HTML: html,
            Text: text,
          }),
        });
      } catch (error) {
        throw new MailSendError('Mailpit send failed', { cause: error });
      }
      if (!response.ok) {
        throw new MailSendError(`Mailpit send failed with status ${response.status}`, {
          statusCode: response.status,
        });
      }
      const body = (await response.json().catch(() => ({}))) as { ID?: unknown };
      return { messageId: typeof body.ID === 'string' ? body.ID : 'mailpit' };
    },
  };
}

/** Sin proveedor configurado: no envía, deja un error en el log y falla (la UI avisa). */
export function createUnconfiguredMailer(deps: Pick<MailerDeps, 'logger'>): Mailer {
  return {
    send(message) {
      deps.logger.error(
        { template: message.template, tenantId: message.tenantId },
        'mailer not configured: set RESEND_API_KEY or MAILPIT_URL',
      );
      return Promise.reject(new MailSendError('Mailer not configured', { retryable: false }));
    },
  };
}

/**
 * Resend si hay RESEND_API_KEY; si no, Mailpit si hay MAILPIT_URL (y se permite, ver
 * mailpitAllowed); si no, ninguno.
 */
export function mailerKind(config: MailerConfig): 'resend' | 'mailpit' | 'none' {
  if (config.resendApiKey) return 'resend';
  if (config.mailpitUrl && mailpitAllowed(config)) return 'mailpit';
  return 'none';
}

export function createMailer(config: MailerConfig, deps: MailerDeps): Mailer {
  if (config.mailpitUrl && !config.resendApiKey && !mailpitAllowed(config)) {
    deps.logger.warn({}, 'MAILPIT_URL ignored in production; set RESEND_API_KEY');
  }
  switch (mailerKind(config)) {
    case 'resend':
      return createResendMailer({ apiKey: config.resendApiKey ?? '', from: config.from }, deps);
    case 'mailpit':
      return createMailpitMailer({ url: config.mailpitUrl ?? '', from: config.from }, deps);
    case 'none':
      return createUnconfiguredMailer(deps);
  }
}
