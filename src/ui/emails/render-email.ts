// MailRenderer de los adaptadores (E5-H2): convierte una plantilla y sus datos en asunto, HTML y
// texto plano con React Email. Reemplaza al antiguo render-text.ts. Para agregar una plantilla:
// su componente en este directorio, una entrada en `renderEmail` y su tipo en MailTemplateData.
import { render, toPlainText } from '@react-email/render';
import { createElement, type ReactElement } from 'react';

import type { MailMessage, MailRenderer, RenderedMail } from '@/shared/ports/mailer';

import { Invitation, invitationSubject } from './invitation';
import { LineCorrected, lineCorrectedSubject } from './line-corrected';
import { NoAssignees, noAssigneesSubject } from './no-assignees';
import { RequestDecided, decidedSubject, type DecidedVariant } from './request-decided';
import { StepPending, stepPendingSubject } from './step-pending';

/** El asunto va en una sola línea: un `\r\n` en un dato permitiría inyectar cabeceras. */
export function singleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

async function renderParts(
  rawSubject: string,
  element: (subject: string) => ReactElement,
): Promise<RenderedMail> {
  const subject = singleLine(rawSubject);
  const html = await render(element(subject));
  return { subject, html, text: toPlainText(html) };
}

function renderDecided(
  variant: DecidedVariant,
  message: Extract<
    MailMessage,
    { template: 'requests.approved' | 'requests.rejected' | 'requests.changes_requested' }
  >,
): Promise<RenderedMail> {
  return renderParts(decidedSubject(variant, message.data), (subject) =>
    createElement(RequestDecided, {
      variant,
      data: message.data,
      locale: message.locale,
      timezone: message.timezone,
      title: subject,
    }),
  );
}

export const renderEmail: MailRenderer = (message: MailMessage) => {
  switch (message.template) {
    case 'identity.invitation':
      return renderParts(invitationSubject(message.data), (subject) =>
        createElement(Invitation, { data: message.data, locale: message.locale, title: subject }),
      );
    case 'approvals.step_pending':
      return renderParts(stepPendingSubject(message.data), (subject) =>
        createElement(StepPending, {
          data: message.data,
          locale: message.locale,
          timezone: message.timezone,
          title: subject,
        }),
      );
    case 'approvals.no_assignees':
      return renderParts(noAssigneesSubject(message.data), (subject) =>
        createElement(NoAssignees, { data: message.data, locale: message.locale, title: subject }),
      );
    case 'requests.approved':
      return renderDecided('approved', message);
    case 'requests.rejected':
      return renderDecided('rejected', message);
    case 'requests.changes_requested':
      return renderDecided('changesRequested', message);
    case 'requests.line_corrected':
      return renderParts(lineCorrectedSubject(message.data), (subject) =>
        createElement(LineCorrected, {
          data: message.data,
          locale: message.locale,
          timezone: message.timezone,
          title: subject,
        }),
      );
  }
};
