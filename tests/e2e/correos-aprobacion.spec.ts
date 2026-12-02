// E5-H2 · Correos de aprobación en Mailpit: al enviar el SOF, el aprobador de almacén recibe «… espera
// tu aprobación» con el enlace a la solicitud; abre ese enlace con su sesión y aprueba; el siguiente
// aprobador (gerencia) recibe su aviso y, al aprobar, el solicitante recibe «… aprobado».
// Requiere el worker de la config de Playwright (envía los correos) y el servidor con MAILPIT_URL.
// Inicios de sesión por proyecto: 3 (solicitante, almacén y gerencia).
import type { Page } from '@playwright/test';

import { messages } from '../../src/ui/messages/es-PE';

import { expect, signIn, test, type Account } from './fixtures/auth';
import { waitForMail, type ReceivedMail } from './fixtures/mailpit';

const t = messages.requests.detail;
const decision = t.decision;
const NUMBER = 'SOF-0001';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Ruta `/solicitudes/<id>` del enlace absoluto del correo. */
function requestPathFrom(mail: ReceivedMail): string {
  const match = /https?:\/\/[^\s"<>]+\/solicitudes\/[0-9a-f-]{36}/.exec(mail.text);
  if (!match) throw new Error(`el correo no trae el enlace a la solicitud:\n${mail.text}`);
  return new URL(match[0]).pathname;
}

/** Cambia de usuario en la misma página: borra la sesión y entra de nuevo. */
async function switchTo(page: Page, account: Account) {
  await page.context().clearCookies();
  await signIn(page, account, /\/bandeja$/);
}

/** Abre la solicitud desde el enlace del correo y aprueba el paso con un comentario. */
async function approveFromLink(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(NUMBER) })).toBeVisible();
  // PRD criterio 3: desde el celular, el enlace abre sin scroll horizontal y con el botón tocable.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const approve = button(page, t.actions.approve);
  await expect(approve).toBeVisible();
  const box = await approve.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await approve.click();
  const dialog = page.getByRole('dialog', { name: decision.approve.title(NUMBER) });
  await dialog.getByRole('button', { name: decision.approve.submit, exact: true }).click();
  await expect(page).toHaveURL(/\?decision=(advanced|approved)$/);
}

test('el aprobador recibe el aviso con el enlace, aprueba, y el solicitante recibe «aprobado»', async ({
  page,
  request,
  accounts,
}) => {
  // Flujo largo (tres inicios de sesión, dos aprobaciones y correos por la cola).
  test.slow();
  const admin = await accounts.create('single');
  const tenantId = admin.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(tenantId);
  const requester = await accounts.addMember(tenantId, ['requester']);
  const warehouse = await accounts.addMember(tenantId, ['warehouse']);
  const manager = await accounts.addMember(tenantId, ['approver']);
  const [draftId] = await accounts.addRequests(tenantId, [
    {
      requesterId: requester.userId,
      status: 'draft',
      reason: 'Mantenimiento de 500 horas',
      lines: [
        { productCode: 'FIL-1', quantity: '2.000', equipmentCode: 'EQ-1' },
        { productCode: 'PER-2', quantity: '3.000' },
      ],
    },
  ]);

  // ── El solicitante envía el borrador ────────────────────────────────────────────────────────
  await signIn(page, requester, /\/bandeja$/);
  await page.goto(`/solicitudes/${draftId}/editar`);
  await button(page, messages.requests.actions.submit).click();
  await expect(page).toHaveURL(/\/solicitudes\/[^/]+\?enviado=1$/);

  // ── Almacén: llega el aviso del paso con el enlace a la solicitud ───────────────────────────
  const pending = await waitForMail(request, warehouse.email, {
    subject: `${NUMBER} espera tu aprobación`,
  });
  expect(pending.html).toContain('Revisar y aprobar');
  const path = requestPathFrom(pending);
  expect(path).toBe(`/solicitudes/${draftId}`);

  await switchTo(page, warehouse);
  await approveFromLink(page, path);

  // ── Gerencia: el siguiente paso avisa a su aprobador ────────────────────────────────────────
  const next = await waitForMail(request, manager.email, {
    subject: `${NUMBER} espera tu aprobación`,
  });
  expect(requestPathFrom(next)).toBe(path);

  await switchTo(page, manager);
  await approveFromLink(page, requestPathFrom(next));

  // ── El solicitante recibe «aprobado» ────────────────────────────────────────────────────────
  const approved = await waitForMail(request, requester.email, {
    subject: `${NUMBER} fue aprobada`,
  });
  expect(approved.text).toContain(NUMBER);
  expect(requestPathFrom(approved)).toBe(path);
});
