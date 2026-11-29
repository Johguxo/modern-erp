// Puerto de correo. Agnóstico de plantillas: el módulo pasa un id de plantilla y sus datos tipados;
// el adaptador los convierte en asunto, HTML y texto plano con un `MailRenderer` (React Email, en
// src/ui/emails/render-email.ts). Para agregar una plantilla: una entrada en `MailTemplateData`.
import type { Locale } from '../context';

/** Marca del cliente en el encabezado y el pie del correo (todo opcional). */
export interface MailBrand {
  /** Nombre visible de la empresa (como `CompanyBrandView.displayName`). */
  readonly displayName: string;
  /** URL pública y absoluta del logo; sin logo, el encabezado lleva solo el nombre. */
  readonly logoUrl?: string | null;
  /** Hex `#RRGGBB` del cliente; solo pinta un filete (el botón usa el color de LinkUs). */
  readonly primaryColor?: string | null;
}

export interface InvitationMailData extends MailBrand {
  /** Enlace absoluto con el token. */
  readonly url: string;
  readonly expiresInDays: number;
}

/** Plantillas y los datos que cada una necesita. */
export interface MailTemplateData {
  readonly 'identity.invitation': InvitationMailData;
}

export type MailTemplate = keyof MailTemplateData;
const MAIL_TEMPLATE_SET: Record<MailTemplate, true> = { 'identity.invitation': true };
/** Todas las plantillas; el `Record` obliga a registrar cada una nueva. */
export const MAIL_TEMPLATES = Object.keys(MAIL_TEMPLATE_SET) as readonly MailTemplate[];

interface MailEnvelope {
  readonly to: readonly string[];
  readonly tenantId: string | null;
  readonly locale: Locale;
  /** Zona IANA del tenant, para mostrar fechas en el correo. */
  readonly timezone: string;
  readonly idempotencyKey?: string;
}

/** Unión discriminada por `template`: cada plantilla lleva sus datos tipados. */
export type MailMessage = {
  [T in MailTemplate]: MailEnvelope & { readonly template: T; readonly data: MailTemplateData[T] };
}[MailTemplate];

export interface RenderedMail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export type MailRenderer = (message: MailMessage) => Promise<RenderedMail>;

export interface Mailer {
  send(message: MailMessage): Promise<{ messageId: string }>;
}

/**
 * Fallo al enviar. `retryable`: 429, 5xx o sin código de estado (red) se reintentan; los demás
 * 4xx (dirección inválida, clave rechazada) y el mailer sin configurar no.
 */
export class MailSendError extends Error {
  readonly retryable: boolean;
  readonly statusCode: number | null;

  constructor(
    message: string,
    options: { statusCode?: number | null; retryable?: boolean; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'MailSendError';
    this.statusCode = options.statusCode ?? null;
    this.retryable = options.retryable ?? isRetryableStatus(this.statusCode);
  }
}

/** 429, 5xx o sin código de estado → reintentable. */
export function isRetryableStatus(statusCode: number | null | undefined): boolean {
  if (statusCode === null || statusCode === undefined) return true;
  return statusCode === 429 || statusCode >= 500;
}
