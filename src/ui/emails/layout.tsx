// Estructura común de los correos (E5-H2): 600 px, encabezado con el logo y el nombre del cliente,
// filete de 4 px con el color del cliente, contenido y pie. Referencia visual: CorreoHK.dc.html.
// Solo texto de React: el contenido del usuario nunca entra como HTML crudo.
import { Body, Button, Container, Head, Html, Img, Preview, Section, Text } from 'react-email';
import type { CSSProperties, ReactNode } from 'react';

import type { MailBrand } from '@/shared/ports/mailer';
import { messages } from '@/ui/messages/es-PE';

// Tokens de docs/ui/design-tokens.md (los correos no leen CSS variables).
export const EMAIL_COLORS = {
  ink: '#0F172A',
  muted: '#475569',
  muted2: '#64748B',
  border: '#E2E8F0',
  bg: '#E9EDF2',
  surface: '#FFFFFF',
  primary: '#0B5CD5',
  primaryForeground: '#FFFFFF',
} as const;

const FONT = "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** El color del cliente solo vale si es `#RRGGBB`; si no, el filete usa el primario de LinkUs. */
export function accentColor(primaryColor: string | null | undefined): string {
  return primaryColor && HEX_COLOR.test(primaryColor) ? primaryColor : EMAIL_COLORS.primary;
}

function isAbsoluteHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** Los enlaces de un correo son siempre absolutos: uno relativo no abre desde el cliente de correo. */
export function assertAbsoluteUrl(value: string): string {
  if (!isAbsoluteHttpUrl(value)) throw new Error('Email links must be absolute http(s) URLs');
  return value;
}

const styles = {
  body: {
    margin: 0,
    padding: '24px 12px',
    backgroundColor: EMAIL_COLORS.bg,
    fontFamily: FONT,
    color: EMAIL_COLORS.ink,
  },
  container: {
    width: '100%',
    maxWidth: '600px',
    margin: '0 auto',
    backgroundColor: EMAIL_COLORS.surface,
    border: `1px solid ${EMAIL_COLORS.border}`,
    borderRadius: '12px',
    overflow: 'hidden',
  },
  header: { padding: '18px 24px', borderBottom: `1px solid ${EMAIL_COLORS.border}` },
  brandName: {
    margin: 0,
    fontSize: '18px',
    fontWeight: 600,
    color: EMAIL_COLORS.ink,
  },
  content: { padding: '24px', fontSize: '15px', lineHeight: '1.5' },
  footer: {
    padding: '14px 24px',
    borderTop: `1px solid ${EMAIL_COLORS.border}`,
  },
} satisfies Record<string, CSSProperties>;

export const paragraph: CSSProperties = {
  margin: '0 0 16px',
  fontSize: '15px',
  lineHeight: '1.5',
  color: EMAIL_COLORS.ink,
};

export const note: CSSProperties = {
  margin: '0',
  fontSize: '13px',
  lineHeight: '1.5',
  color: EMAIL_COLORS.muted,
};

export interface EmailLayoutProps extends MailBrand {
  /** Idioma del correo (`message.locale`), para `<html lang>`. */
  readonly locale: string;
  /** Asunto: va en el `<title>` del HTML. */
  readonly title: string;
  readonly preview: string;
  readonly children: ReactNode;
}

export function EmailLayout({
  displayName,
  logoUrl,
  primaryColor,
  locale,
  title,
  preview,
  children,
}: EmailLayoutProps) {
  const logo = logoUrl && isAbsoluteHttpUrl(logoUrl) ? logoUrl : null;
  return (
    <Html lang={locale}>
      <Head>
        <title>{title}</title>
      </Head>
      <Preview>{preview}</Preview>
      <Body style={styles.body}>
        <Container style={styles.container}>
          {/* Filete de 4 px con el color del cliente (el botón no lo usa, por el contraste). */}
          <Section
            data-skip-in-text="true"
            style={{
              height: '4px',
              lineHeight: '4px',
              fontSize: '0',
              backgroundColor: accentColor(primaryColor),
            }}
          >
            &nbsp;
          </Section>
          <Section style={styles.header}>
            {logo ? (
              <Img
                src={logo}
                alt=""
                height="32"
                style={{ display: 'block', height: '32px', width: 'auto', marginBottom: '8px' }}
              />
            ) : null}
            <Text style={styles.brandName}>{displayName}</Text>
          </Section>
          <Section style={styles.content}>{children}</Section>
          <Section style={styles.footer}>
            <Text
              style={{ margin: 0, fontSize: '12px', lineHeight: '1.5', color: EMAIL_COLORS.muted2 }}
            >
              {messages.emails.footer(displayName)}
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

/** Botón de unos 48 px (15 px de texto y 14 px de relleno vertical) con el `--primary` de los tokens. No sale en el texto plano (lo cubre el enlace). */
export function EmailButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Section style={{ margin: '0 0 16px' }} data-skip-in-text="true">
      <Button
        href={assertAbsoluteUrl(href)}
        style={{
          display: 'inline-block',
          backgroundColor: EMAIL_COLORS.primary,
          color: EMAIL_COLORS.primaryForeground,
          borderRadius: '10px',
          fontSize: '15px',
          fontWeight: 600,
          // El alto sale del relleno: el `span` interno del botón fija su propio line-height.
          padding: '14px 28px',
          textDecoration: 'none',
        }}
      >
        {children}
      </Button>
    </Section>
  );
}
