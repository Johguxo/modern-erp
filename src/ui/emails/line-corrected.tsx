// Correo «línea corregida» (E5-H2, informativo): al solicitante y a quienes ya firmaron la ronda,
// con la línea, el motivo, quién corrigió y el total antes y después.
import { Text } from 'react-email';

import type { LineCorrectedMailData } from '@/shared/ports/mailer';
import { formatDateTime } from '@/ui/format/date';
import { formatMoney } from '@/ui/format/money';
import { messages } from '@/ui/messages/es-PE';

import { EmailButton, EmailLayout, note, paragraph } from './layout';
import { FallbackLink, SummaryBlock, summaryRows } from './request-summary';

const m = messages.emails;

export function lineCorrectedSubject(data: LineCorrectedMailData): string {
  return m.lineCorrected.subject(data.number, data.lineNo);
}

export function LineCorrected({
  data,
  locale,
  timezone,
  title,
}: {
  data: LineCorrectedMailData;
  locale: string;
  timezone: string;
  title: string;
}) {
  const by = data.correctedByName ?? m.lineCorrected.someone;
  const intro =
    data.changeType === 'add'
      ? m.lineCorrected.introAdded(data.number, data.lineNo, by)
      : data.changeType === 'remove'
        ? m.lineCorrected.introRemoved(data.number, data.lineNo, by)
        : m.lineCorrected.intro(data.number, data.lineNo, by);
  const rows = summaryRows(
    data,
    [
      { label: m.lineCorrected.line, value: String(data.lineNo) },
      { label: m.lineCorrected.reason, value: data.reason },
      { label: m.lineCorrected.totalBefore, value: formatMoney(data.previousTotal, data.currency) },
      { label: m.lineCorrected.totalAfter, value: formatMoney(data.newTotal, data.currency) },
    ],
    { total: false },
  );
  return (
    <EmailLayout
      displayName={data.displayName}
      logoUrl={data.logoUrl}
      primaryColor={data.primaryColor}
      locale={locale}
      title={title}
      preview={m.lineCorrected.preview(data.number, data.lineNo)}
    >
      <Text style={paragraph}>{m.greeting(data.recipientName)}</Text>
      <Text style={paragraph}>{intro}</Text>
      <SummaryBlock rows={rows} />
      <Text style={{ ...note, margin: '0 0 16px' }}>
        {m.lineCorrected.at(formatDateTime(data.correctedAt, timezone))}
        {data.reconfirmation ? ` ${m.lineCorrected.reconfirmationNote}` : ''}
      </Text>
      <EmailButton href={data.url}>{m.lineCorrected.cta}</EmailButton>
      <FallbackLink href={data.url} />
    </EmailLayout>
  );
}
