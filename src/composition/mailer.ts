// Mailer compartido (E1-H3, E5-H2): lo usan la web (invitaciones, recuperación) y el worker
// (avisos de aprobación). Vive fuera de src/app porque el worker no puede importar de ahí. Elige
// el adaptador según el entorno y le pasa el renderer de React Email, cargado al primer envío.
import { getEnv } from '@/env';
import { createMailer } from '@/shared/adapters/mailers';
import { getLogger } from '@/shared/adapters/pino-logger';
import type { MailRenderer, Mailer } from '@/shared/ports/mailer';

/**
 * React Email y sus dependencias son pesadas: el arranque de la web y del worker no las paga
 * (ni falla por ellas antes de validar el entorno); se cargan en el primer envío.
 */
const lazyRenderer: MailRenderer = async (message) => {
  const { renderEmail } = await import('@/ui/emails/render-email');
  return renderEmail(message);
};

let cached: Mailer | undefined;

/** Perezoso: `next build` y las pruebas compilan sin .env.local. */
export function getMailer(): Mailer {
  if (!cached) {
    const env = getEnv();
    cached = createMailer(
      {
        from: env.MAIL_FROM,
        resendApiKey: env.RESEND_API_KEY,
        mailpitUrl: env.MAILPIT_URL,
        production: env.NODE_ENV === 'production',
        appUrl: env.APP_URL,
      },
      { render: lazyRenderer, logger: getLogger() },
    );
  }
  return cached;
}
