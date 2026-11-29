// Correo de invitación (E1-H3, E5-H2): empresa, botón con el enlace del token y vencimiento.
import { Link, Text } from '@react-email/components';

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
  return m.invitation.subject(data.tenantName);
}

export function Invitation(data: InvitationMailData) {
  const url = assertAbsoluteUrl(data.url);
  return (
    <EmailLayout
      tenantName={data.tenantName}
      logoUrl={data.logoUrl}
      brandColor={data.brandColor}
      preview={m.invitation.preview(data.tenantName)}
    >
      <Text style={paragraph}>{m.invitation.greeting}</Text>
      <Text style={paragraph}>{m.invitation.intro(data.tenantName)}</Text>
      <Text style={paragraph}>{m.invitation.instructions}</Text>
      <EmailButton href={url}>{m.invitation.cta}</EmailButton>
      <Text style={{ ...note, margin: '0 0 16px', wordBreak: 'break-all' }}>
        <Link href={url} style={{ color: EMAIL_COLORS.primary }}>
          {url}
        </Link>
      </Text>
      <Text style={note}>{m.invitation.expires(data.expiresInDays)}</Text>
    </EmailLayout>
  );
}
