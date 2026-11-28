// Asunto y texto plano de cada plantilla de correo, con los textos de es-PE (E1-H3). Es el
// MailRenderer de los adaptadores de src/shared/adapters/mailers.ts. React Email llega en E5-H2.
import type { MailMessage, MailTemplate, RenderedMail } from '@/shared/ports/mailer';
import { messages } from '@/ui/messages/es-PE';

const RENDERERS: Record<
  MailTemplate,
  (data: Record<string, string | number>) => Pick<RenderedMail, 'subject' | 'text'>
> = {
  'identity.invitation': (data) => ({
    subject: messages.emails.invitation.subject(data),
    text: messages.emails.invitation.text(data),
  }),
};

// Transitorio (el HTML real llega con render-email.ts en el siguiente commit).
export function renderEmailText(message: MailMessage): Promise<RenderedMail> {
  const mail = RENDERERS[message.template](
    message.data as unknown as Record<string, string | number>,
  );
  return Promise.resolve({ ...mail, html: '' });
}
