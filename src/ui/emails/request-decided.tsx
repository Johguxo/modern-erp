// Correo de resultado (E5-H2): al solicitante cuando el SOF se aprueba, se rechaza o se le piden
// cambios. Una sola plantilla con tres variantes; el comentario del aprobador sale como texto.
import { Text } from 'react-email';

import type { RequestDecidedMailData } from '@/shared/ports/mailer';
import { formatDateTime } from '@/ui/format/date';
import { messages } from '@/ui/messages/es-PE';

import { EMAIL_COLORS, EmailButton, EmailLayout, note, paragraph } from './layout';
import { FallbackLink, SummaryBlock, summaryRows } from './request-summary';

const m = messages.emails;

export type DecidedVariant = 'approved' | 'rejected' | 'changesRequested';

export function decidedSubject(variant: DecidedVariant, data: RequestDecidedMailData): string {
  return m.decided[variant].subject(data.number);
}

export function RequestDecided({
  variant,
  data,
  locale,
  timezone,
  title,
}: {
  variant: DecidedVariant;
  data: RequestDecidedMailData;
  locale: string;
  timezone: string;
  title: string;
}) {
  const texts = m.decided[variant];
  return (
    <EmailLayout
      displayName={data.displayName}
      logoUrl={data.logoUrl}
      primaryColor={data.primaryColor}
      locale={locale}
      title={title}
      preview={texts.preview(data.number)}
    >
      <Text style={paragraph}>{m.greeting(data.recipientName)}</Text>
      <Text style={paragraph}>{texts.intro(data.number)}</Text>
      {data.decidedByName ? (
        <Text style={{ ...note, margin: '0 0 16px' }}>
          {m.decided.decidedBy(data.decidedByName, formatDateTime(data.decidedAt, timezone))}
        </Text>
      ) : null}
      {data.comment ? (
        <Text
          style={{
            ...paragraph,
            padding: '10px 14px',
            borderLeft: `4px solid ${EMAIL_COLORS.border}`,
            backgroundColor: '#F8FAFC',
          }}
        >
          {m.decided.commentLabel}: {data.comment}
        </Text>
      ) : null}
      <SummaryBlock rows={summaryRows(data)} />
      {variant === 'changesRequested' ? (
        <Text style={paragraph}>{m.decided.changesRequested.instructions}</Text>
      ) : null}
      <EmailButton href={data.url}>{m.decided.cta}</EmailButton>
      <FallbackLink href={data.url} />
    </EmailLayout>
  );
}
