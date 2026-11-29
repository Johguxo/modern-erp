// Correo de invitación (E1-H3, E5-H2): empresa, botón con el enlace del token y vencimiento.
import { Link, Text } from 'react-email';

import type { InvitationMailData } from '@/shared/ports/mailer';
import { messages } from '@/ui/messages/es-PE';

import {
  EMAIL_COLORS,
  EmailButton,
  EmailLayout,
  assertAbsoluteUrl,
  note,
  paragraph,
} from './layout';

const m = messages.emails;

export function invitationSubject(data: InvitationMailData): string {
  return m.invitation.subject(data.displayName);
}

export function Invitation({
  data,
  locale,
  title,
}: {
  data: InvitationMailData;
  locale: string;
  title: string;
}) {
  const url = assertAbsoluteUrl(data.url);
  return (
    <EmailLayout
      displayName={data.displayName}
      logoUrl={data.logoUrl}
      primaryColor={data.primaryColor}
      locale={locale}
      title={title}
      preview={m.invitation.preview(data.displayName)}
    >
      <Text style={paragraph}>{m.invitation.greeting}</Text>
      <Text style={paragraph}>{m.invitation.intro(data.displayName)}</Text>
      <Text style={paragraph}>{m.invitation.instructions}</Text>
      <EmailButton href={url}>{m.invitation.cta}</EmailButton>
      <Text style={{ ...note, margin: '0 0 16px', wordBreak: 'break-all' }}>
        <Link href={url} style={{ color: EMAIL_COLORS.primary, textDecoration: 'underline' }}>
          {url}
        </Link>
      </Text>
      <Text style={note}>{m.invitation.expires(data.expiresInDays)}</Text>
    </EmailLayout>
  );
}
