// Correo «paso sin aprobadores» (E5-H2): a quien administra la política, para que la corrija.
import { Text } from 'react-email';

import type { NoAssigneesMailData } from '@/shared/ports/mailer';
import { messages } from '@/ui/messages/es-PE';

import { EmailButton, EmailLayout, paragraph } from './layout';
import { FallbackLink, SummaryBlock, summaryRows } from './request-summary';

const m = messages.emails;

export function noAssigneesSubject(data: NoAssigneesMailData): string {
  return m.noAssignees.subject(data.number);
}

export function NoAssignees({
  data,
  locale,
  title,
}: {
  data: NoAssigneesMailData;
  locale: string;
  title: string;
}) {
  return (
    <EmailLayout
      displayName={data.displayName}
      logoUrl={data.logoUrl}
      primaryColor={data.primaryColor}
      locale={locale}
      title={title}
      preview={m.noAssignees.preview(data.number)}
    >
      <Text style={paragraph}>{m.greeting(data.recipientName)}</Text>
      <Text style={paragraph}>{m.noAssignees.intro(data.number, data.stepName)}</Text>
      <SummaryBlock rows={summaryRows(data)} />
      <Text style={paragraph}>{m.noAssignees.instructions}</Text>
      <EmailButton href={data.policyUrl}>{m.noAssignees.cta}</EmailButton>
      <FallbackLink href={data.policyUrl} />
    </EmailLayout>
  );
}
