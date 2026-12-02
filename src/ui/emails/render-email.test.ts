// E1-H3 y E5-H2 · Las plantillas salen en HTML y texto plano, con el contenido del usuario
// escapado, enlaces absolutos y el asunto en una línea.
import { describe, expect, it } from 'vitest';

import type { InvitationMailData, MailMessage } from '@/shared/ports/mailer';

import { renderEmail, singleLine } from './render-email';

const url = 'http://localhost:3000/invitacion/abc123';

function invitation(data: Partial<InvitationMailData> = {}): MailMessage {
  return {
    to: ['ana@genrent.pe'],
    template: 'identity.invitation',
    data: { displayName: 'Genrent', url, expiresInDays: 7, ...data },
    tenantId: '11111111-1111-4111-8111-111111111111',
    locale: 'es-PE',
    timezone: 'America/Lima',
  };
}

describe('renderEmail · identity.invitation', () => {
  it('devuelve asunto, HTML y texto con la empresa, el enlace y el vencimiento', async () => {
    const mail = await renderEmail(invitation());

    expect(mail.subject).toBe('Te invitaron a Genrent en LinkUs');
    expect(mail.html).toContain('<html');
    expect(mail.html).toContain('Genrent');
    expect(mail.html).toContain('Aceptar invitación');
    expect(mail.html).toContain('max-width:600px');
    expect(mail.text).toContain('Genrent');
    expect(mail.text).toContain('El enlace vence en 7 días.');
    expect(mail.text).not.toMatch(/<[a-z]/i);
  });

  it('el enlace va en una línea propia del texto plano', async () => {
    const { text } = await renderEmail(invitation());

    expect(text.split('\n').map((line) => line.trim())).toContain(url);
  });

  it('el href es absoluto', async () => {
    const { html } = await renderEmail(invitation());

    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href).toMatch(/^https?:\/\//);
  });

  it('rechaza un enlace relativo', async () => {
    await expect(renderEmail(invitation({ url: '/invitacion/abc' }))).rejects.toThrow(/absolute/);
  });

  it('un <script> en un dato sale escapado, no como HTML', async () => {
    const mail = await renderEmail(invitation({ displayName: '<script>alert(1)</script>' }));

    expect(mail.html).not.toContain('<script>alert(1)');
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('sin logo sale solo el nombre del cliente; con logo, la imagen decorativa (alt vacío)', async () => {
    const without = await renderEmail(invitation());
    expect(without.html).not.toContain('<img');
    expect(without.html).toContain('Genrent');

    const withLogo = await renderEmail(
      invitation({ logoUrl: 'https://cdn.linkus.pe/brand/genrent.png' }),
    );
    expect(withLogo.html).toContain('<img');
    expect(withLogo.html).toContain('src="https://cdn.linkus.pe/brand/genrent.png"');
    expect(withLogo.html).toContain('alt=""');
  });

  it('un logo que no es una URL http(s) no se usa', async () => {
    const mail = await renderEmail(invitation({ logoUrl: 'javascript:alert(1)' }));

    expect(mail.html).not.toContain('<img');
    expect(mail.html).not.toContain('javascript:');
  });

  it('el filete usa el color del cliente solo si es un hex válido', async () => {
    const valid = await renderEmail(invitation({ primaryColor: '#C2410C' }));
    expect(valid.html).toContain('background-color:#C2410C');

    const invalid = await renderEmail(invitation({ primaryColor: 'red;} body{display:none' }));
    expect(invalid.html).not.toContain('body{display:none');
    expect(invalid.html).toContain('background-color:#0B5CD5');
  });

  it('el botón usa el primario de los tokens, no el color del cliente', async () => {
    const { html } = await renderEmail(invitation({ primaryColor: '#C2410C' }));

    const button = /<a [^>]*background-color:[^>]*>/.exec(html)?.[0] ?? '';
    expect(button).toContain('background-color:#0B5CD5');
    expect(button).not.toContain('#C2410C');
  });

  it('el botón se dimensiona con relleno, sin alto fijo que el span interno ignore', async () => {
    const { html } = await renderEmail(invitation());

    const button = /<a [^>]*background-color:[^>]*>/.exec(html)?.[0] ?? '';
    expect(button).toContain('padding:14px 28px');
    expect(button).not.toMatch(/(?:^|[s";])height:/);
  });

  it('el HTML lleva el idioma del mensaje y el asunto en <title>', async () => {
    const { html, subject } = await renderEmail(invitation());

    expect(html).toContain('lang="es-PE"');
    expect(html).toContain(`<title>${subject}</title>`);
  });

  it('el texto plano no empieza con espacios del filete', async () => {
    const { text } = await renderEmail(invitation());

    expect(text).toBe(text.trimStart());
  });

  it('el enlace del texto gris va subrayado', async () => {
    const { html } = await renderEmail(invitation());

    const anchors = [...html.matchAll(/<a [^>]*>/g)].map((match) => match[0]);
    const link =
      anchors.find((tag) => tag.includes(`href="${url}"`) && !tag.includes('background-color')) ??
      '';
    expect(link).toContain('text-decoration:underline');
  });

  it('el asunto no tiene saltos de línea aunque el dato los traiga', async () => {
    const mail = await renderEmail(invitation({ displayName: 'Genrent\r\nBcc: x@evil.com' }));

    expect(mail.subject).not.toMatch(/[\r\n]/);
  });

  it('no incluye el correo del invitado ni el id del tenant', async () => {
    const mail = await renderEmail(invitation());

    const all = `${mail.subject}\n${mail.html}\n${mail.text}`;
    expect(all).not.toContain('ana@genrent.pe');
    expect(all).not.toContain('11111111-1111-4111-8111-111111111111');
  });
});

describe('singleLine', () => {
  it('colapsa saltos de línea y espacios', () => {
    expect(singleLine('a\r\nb\n\nc  d')).toBe('a b c d');
  });
});

// ── Correos de aprobación (E5-H2) ────────────────────────────────────────────────────────────

const requestUrl = 'https://app.linkus.pe/solicitudes/6f8d0a52-0000-4000-8000-000000000001';

const summary = {
  displayName: 'Genrent',
  logoUrl: 'https://cdn.linkus.pe/brand/genrent.png',
  primaryColor: '#C2410C',
  number: 'SOF-000012',
  requesterName: 'Rosa Quispe',
  costCenterLabel: 'CC-100 · Mantenimiento',
  reason: 'Cambio de filtros <b>urgente</b>',
  totalAmount: '1234.50',
  currency: 'PEN' as const,
  url: requestUrl,
};

function envelope<T extends MailMessage['template']>(template: T, data: unknown): MailMessage {
  return {
    to: ['x@genrent.pe'],
    template,
    data,
    tenantId: '11111111-1111-4111-8111-111111111111',
    locale: 'es-PE',
    timezone: 'America/Lima',
  } as MailMessage;
}

describe('renderEmail · approvals.step_pending', () => {
  const data = {
    ...summary,
    recipientName: 'Ana',
    stepName: 'Almacén',
    reconfirmation: false,
    submittedAt: '2026-11-20T02:30:00.000Z',
  };

  it('asunto, botón «Revisar y aprobar» con el enlace absoluto y monto con formatMoney', async () => {
    const mail = await renderEmail(envelope('approvals.step_pending', data));

    expect(mail.subject).toBe('SOF-000012 espera tu aprobación');
    expect(mail.html).toContain('Revisar y aprobar');
    expect(mail.html).toContain(`href="${requestUrl}"`);
    expect(mail.text).toContain('S/');
    expect(mail.text).toContain('1,234.50');
    expect(mail.text.split('\n').map((line) => line.trim())).toContain(requestUrl);
  });

  it('sin nombre del solicitante usa «Alguien de tu equipo»', async () => {
    const { text } = await renderEmail(
      envelope('approvals.step_pending', { ...data, requesterName: '' }),
    );

    expect(text).toContain('Alguien de tu equipo envió la solicitud SOF-000012');
  });

  it('muestra la fecha en la zona del tenant (Lima es UTC-5)', async () => {
    const { text } = await renderEmail(envelope('approvals.step_pending', data));

    expect(text).toContain('19 nov. 2026');
  });

  it('escapa el motivo del usuario', async () => {
    const { html } = await renderEmail(envelope('approvals.step_pending', data));

    expect(html).not.toContain('<b>urgente');
    expect(html).toContain('&lt;b&gt;urgente&lt;/b&gt;');
  });

  it('la reconfirmación cambia el asunto y nombra el paso «Reconfirmación»', async () => {
    const mail = await renderEmail(
      envelope('approvals.step_pending', { ...data, reconfirmation: true }),
    );

    expect(mail.subject).toBe('SOF-000012 necesita tu reconfirmación');
    expect(mail.text).toContain('Reconfirmación');
  });

  it('el recordatorio cambia el asunto y dice desde cuándo espera, en la zona del tenant', async () => {
    const reminder = { ...data, reminder: true, pendingSince: '2026-11-20T02:30:00.000Z' };
    const mail = await renderEmail(envelope('approvals.step_pending', reminder));

    expect(mail.subject).toBe('Recordatorio: SOF-000012 espera tu aprobación');
    expect(mail.text).toContain('Pendiente desde 19 nov. 2026');
    expect(mail.html).toContain('Revisar y aprobar');
  });

  it('el recordatorio de una reconfirmación tiene su propio asunto', async () => {
    const mail = await renderEmail(
      envelope('approvals.step_pending', { ...data, reminder: true, reconfirmation: true }),
    );

    expect(mail.subject).toBe('Recordatorio: SOF-000012 necesita tu reconfirmación');
    expect(mail.text).not.toContain('Pendiente desde');
  });

  it('lleva la marca del cliente', async () => {
    const { html } = await renderEmail(envelope('approvals.step_pending', data));

    expect(html).toContain('src="https://cdn.linkus.pe/brand/genrent.png"');
    expect(html).toContain('background-color:#C2410C');
  });
});

describe('renderEmail · approvals.no_assignees', () => {
  it('lleva el botón «Revisar la política» al enlace de la política', async () => {
    const policyUrl = 'https://app.linkus.pe/configuracion/aprobaciones';
    const mail = await renderEmail(
      envelope('approvals.no_assignees', {
        ...summary,
        recipientName: 'Admin',
        stepName: 'Gerencia',
        policyUrl,
      }),
    );

    expect(mail.subject).toBe('SOF-000012 no tiene aprobadores asignados');
    expect(mail.html).toContain('Revisar la política');
    expect(mail.html).toContain(`href="${policyUrl}"`);
    expect(mail.text).toContain('Gerencia');
  });
});

describe('renderEmail · resultado del SOF', () => {
  const decided = {
    ...summary,
    recipientName: 'Rosa',
    decidedByName: 'Ana Pérez',
    stepName: 'Almacén',
    decidedAt: '2026-11-21T15:00:00.000Z',
    comment: null,
  };

  it('aprobado', async () => {
    const mail = await renderEmail(envelope('requests.approved', decided));

    expect(mail.subject).toBe('SOF-000012 fue aprobada');
    expect(mail.text).toContain('Ana Pérez');
  });

  it('rechazado y cambios pedidos llevan el comentario del aprobador, escapado', async () => {
    const comment = 'Falta el <i>presupuesto</i>';
    const rejected = await renderEmail(envelope('requests.rejected', { ...decided, comment }));
    const changes = await renderEmail(
      envelope('requests.changes_requested', { ...decided, comment }),
    );

    expect(rejected.subject).toBe('SOF-000012 fue rechazada');
    expect(changes.subject).toBe('SOF-000012 necesita cambios');
    for (const mail of [rejected, changes]) {
      expect(mail.html).toContain('Falta el &lt;i&gt;presupuesto&lt;/i&gt;');
      expect(mail.html).not.toContain('<i>presupuesto');
      expect(mail.text).toContain('Comentario');
    }
  });
});

describe('renderEmail · requests.line_corrected', () => {
  it('línea, motivo, quién corrigió y total antes y después', async () => {
    const mail = await renderEmail(
      envelope('requests.line_corrected', {
        ...summary,
        recipientName: 'Rosa',
        lineNo: 2,
        changeType: 'update',
        reason: 'Precio mal digitado',
        correctedByName: 'Luis Rojas',
        correctedAt: '2026-11-22T16:00:00.000Z',
        previousTotal: '1000.00',
        newTotal: '1234.50',
        reconfirmation: true,
      }),
    );

    expect(mail.subject).toBe('Se corrigió la línea 2 de SOF-000012');
    expect(mail.text).toContain('Luis Rojas');
    expect(mail.text).toContain('Precio mal digitado');
    expect(mail.text).toContain('1,000.00');
    expect(mail.text).toContain('1,234.50');
    expect(mail.text).toContain('reconfirmación');
  });
});
