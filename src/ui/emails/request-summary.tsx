// Bloque con los datos del SOF que repiten los correos de aprobación (E5-H2) y el enlace de respaldo
// del botón. Solo texto de React: el motivo y los nombres los escribe el usuario.
import { Link, Section, Text } from 'react-email';

import type { RequestMailSummary } from '@/shared/ports/mailer';
import { formatMoney } from '@/ui/format/money';
import { messages } from '@/ui/messages/es-PE';

import { EMAIL_COLORS, assertAbsoluteUrl, note } from './layout';

const m = messages.emails;

export interface SummaryRow {
  readonly label: string;
  readonly value: string;
}

/** Nombre de quien envió la solicitud; si falta, un respaldo para que el texto no quede vacío. */
export const requesterOf = (data: { readonly requesterName: string }): string =>
  data.requesterName.trim() || m.summary.requesterFallback;

/** Filas comunes del SOF; cada plantilla agrega las suyas (paso, fecha de envío...). */
export function summaryRows(
  data: RequestMailSummary,
  extra: readonly SummaryRow[] = [],
  options: { readonly total?: boolean } = {},
): SummaryRow[] {
  return [
    { label: m.summary.number, value: data.number },
    { label: m.summary.requester, value: requesterOf(data) },
    ...(data.costCenterLabel ? [{ label: m.summary.costCenter, value: data.costCenterLabel }] : []),
    ...(data.reason ? [{ label: m.summary.reason, value: data.reason }] : []),
    ...extra,
    ...(options.total === false
      ? []
      : [{ label: m.summary.total, value: formatMoney(data.totalAmount, data.currency) }]),
  ];
}

export function SummaryBlock({ rows }: { rows: readonly SummaryRow[] }) {
  return (
    <Section
      style={{
        margin: '0 0 20px',
        padding: '12px 16px',
        backgroundColor: '#F8FAFC',
        border: `1px solid ${EMAIL_COLORS.border}`,
        borderRadius: '8px',
      }}
    >
      {rows.map((row) => (
        <Text
          key={row.label}
          style={{
            margin: '0 0 4px',
            fontSize: '14px',
            lineHeight: '1.5',
            color: EMAIL_COLORS.ink,
          }}
        >
          <span style={{ color: EMAIL_COLORS.muted }}>{row.label}: </span>
          {row.value}
        </Text>
      ))}
    </Section>
  );
}

/** Enlace de respaldo bajo el botón (el texto plano lo usa como único acceso). */
export function FallbackLink({ href }: { href: string }) {
  const url = assertAbsoluteUrl(href);
  return (
    <>
      <Text style={{ ...note, margin: '0 0 4px' }}>{m.linkHint}</Text>
      <Text style={{ ...note, margin: '0 0 16px', wordBreak: 'break-all' }}>
        <Link href={url} style={{ color: EMAIL_COLORS.primary, textDecoration: 'underline' }}>
          {url}
        </Link>
      </Text>
    </>
  );
}
