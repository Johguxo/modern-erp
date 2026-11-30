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

/** Resumen del SOF que repiten los correos de aprobación (E5-H2). Las fechas son ISO 8601 (UTC). */
export interface RequestMailSummary extends MailBrand {
  readonly number: string;
  readonly requesterName: string;
  readonly costCenterLabel: string | null;
  readonly reason: string | null;
  /** Texto decimal (ADR-005): se formatea con la moneda al renderizar. */
  readonly totalAmount: string;
  readonly currency: 'PEN' | 'USD';
  /** Enlace absoluto a `/solicitudes/{id}`. */
  readonly url: string;
}

/** Paso pendiente: al aprobador asignado (`approvals.step_pending`). */
export interface StepPendingMailData extends RequestMailSummary {
  readonly recipientName: string;
  readonly stepName: string;
  /** Paso «Reconfirmación» creado por una corrección que subió el total (E4-H4). */
  readonly reconfirmation: boolean;
  readonly submittedAt: string | null;
  /** Recordatorio de un paso que sigue pendiente (E5-H3). */
  readonly reminder?: boolean;
  /** Desde cuándo espera el paso (ISO), solo en los recordatorios. */
  readonly pendingSince?: string | null;
}

/** Paso sin aprobadores: a quien administra la política (`approvals.no_assignees`). */
export interface NoAssigneesMailData extends RequestMailSummary {
  readonly recipientName: string;
  readonly stepName: string;
  /** Enlace absoluto a la pantalla de la política de aprobación. */
  readonly policyUrl: string;
}

/** Resultado de la ronda: al solicitante (`requests.approved`, `rejected`, `changes_requested`). */
export interface RequestDecidedMailData extends RequestMailSummary {
  readonly recipientName: string;
  readonly decidedByName: string | null;
  readonly stepName: string | null;
  readonly decidedAt: string;
  /** Comentario del aprobador (obligatorio al rechazar y al pedir cambios). */
  readonly comment: string | null;
}

/** Línea corregida: informativo al solicitante y a quienes ya firmaron (`requests.line_corrected`). */
export interface LineCorrectedMailData extends RequestMailSummary {
  readonly recipientName: string;
  readonly lineNo: number;
  readonly changeType: 'update' | 'add' | 'remove';
  readonly reason: string;
  readonly correctedByName: string | null;
  readonly correctedAt: string;
  readonly previousTotal: string;
  readonly newTotal: string;
  readonly reconfirmation: boolean;
}

/** Plantillas y los datos que cada una necesita. */
export interface MailTemplateData {
  readonly 'identity.invitation': InvitationMailData;
  readonly 'approvals.step_pending': StepPendingMailData;
  readonly 'approvals.no_assignees': NoAssigneesMailData;
  readonly 'requests.approved': RequestDecidedMailData;
  readonly 'requests.rejected': RequestDecidedMailData;
  readonly 'requests.changes_requested': RequestDecidedMailData;
  readonly 'requests.line_corrected': LineCorrectedMailData;
}

export type MailTemplate = keyof MailTemplateData;
const MAIL_TEMPLATE_SET: Record<MailTemplate, true> = {
  'identity.invitation': true,
  'approvals.step_pending': true,
  'approvals.no_assignees': true,
  'requests.approved': true,
  'requests.rejected': true,
  'requests.changes_requested': true,
  'requests.line_corrected': true,
};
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
