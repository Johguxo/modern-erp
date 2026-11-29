// MailRenderer de los adaptadores (E5-H2): convierte una plantilla y sus datos en asunto, HTML y
// texto plano con React Email. Reemplaza al antiguo render-text.ts. Para agregar una plantilla:
// su componente en este directorio, una entrada en `renderEmail` y su tipo en MailTemplateData.
import { render, toPlainText } from '@react-email/render';
import { createElement, type ReactElement } from 'react';

import type { MailMessage, MailRenderer, RenderedMail } from '@/shared/ports/mailer';

import { Invitation, invitationSubject } from './invitation';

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

export const renderEmail: MailRenderer = (message: MailMessage) => {
  switch (message.template) {
    case 'identity.invitation':
      return renderParts(invitationSubject(message.data), (subject) =>
        createElement(Invitation, { data: message.data, locale: message.locale, title: subject }),
      );
  }
};
