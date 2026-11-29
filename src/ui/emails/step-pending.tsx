// Correo «paso pendiente» (E5-H2): al aprobador asignado, con el botón que abre la solicitud.
// También sirve al paso «Reconfirmación» que crea una corrección que sube el total (E4-H4).
import { Text } from 'react-email';

import type { StepPendingMailData } from '@/shared/ports/mailer';
import { formatDateTime } from '@/ui/format/date';
import { messages } from '@/ui/messages/es-PE';

import { EmailButton, EmailLayout, paragraph } from './layout';
import { FallbackLink, requesterOf, SummaryBlock, summaryRows } from './request-summary';

const m = messages.emails;

export function stepPendingSubject(data: StepPendingMailData): string {
  if (data.reminder) {
    return data.reconfirmation
      ? m.stepPending.subjectReminderReconfirmation(data.number)
      : m.stepPending.subjectReminder(data.number);
  }
  return data.reconfirmation
    ? m.stepPending.subjectReconfirmation(data.number)
    : m.stepPending.subject(data.number);
}

function intro(data: StepPendingMailData): string {
  if (data.reminder) {
    return data.reconfirmation
      ? m.stepPending.introReminderReconfirmation(data.number)
      : m.stepPending.introReminder(data.number, requesterOf(data));
  }
  return data.reconfirmation
    ? m.stepPending.introReconfirmation(data.number)
    : m.stepPending.intro(data.number, requesterOf(data));
}

export function StepPending({
  data,
  locale,
  timezone,
  title,
}: {
  data: StepPendingMailData;
  locale: string;
  timezone: string;
  title: string;
}) {
  const rows = summaryRows(data, [
    {
      label: m.summary.step,
      value: data.reconfirmation ? m.stepPending.reconfirmationName : data.stepName,
    },
    ...(data.submittedAt
      ? [{ label: m.summary.submittedAt, value: formatDateTime(data.submittedAt, timezone) }]
      : []),
  ]);
  return (
    <EmailLayout
      displayName={data.displayName}
      logoUrl={data.logoUrl}
      primaryColor={data.primaryColor}
      locale={locale}
      title={title}
      preview={
        data.reminder
          ? m.stepPending.previewReminder(data.number)
          : m.stepPending.preview(data.number, requesterOf(data))
      }
    >
      <Text style={paragraph}>{m.greeting(data.recipientName)}</Text>
      <Text style={paragraph}>{intro(data)}</Text>
      {data.reminder && data.pendingSince ? (
        <Text style={paragraph}>
          {m.stepPending.pendingSince(formatDateTime(data.pendingSince, timezone, 'date'))}
        </Text>
      ) : null}
      <SummaryBlock rows={rows} />
      <EmailButton href={data.url}>{m.stepPending.cta}</EmailButton>
      <FallbackLink href={data.url} />
    </EmailLayout>
  );
}
