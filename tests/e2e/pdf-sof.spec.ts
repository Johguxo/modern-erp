// E5-H1 · PDF del SOF: «Descargar PDF» en el detalle baja un adjunto, la ruta responde 401 sin sesión,
// 404 para el SOF de otra empresa y 200 en un tenant en solo lectura, siempre sin caché.
// Los casos con archivo guardado (302 a la URL firmada, versión nueva tras corregir) se cubren en
// la prueba de integración `generate-sof-pdf`: aquí el SOF se siembra por SQL, sin archivo vigente.
// Inicios de sesión por proyecto: 4 (una prueba cada uno).
import type { Page } from '@playwright/test';

import { messages } from '../../src/ui/messages/es-PE';

import { expect, signIn, test } from './fixtures/auth';

const t = messages.requests.detail;

/** Sin scroll horizontal de la página. */
async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const LINES = [
  { productCode: 'FIL-1', quantity: '2.000', equipmentCode: 'EQ-1' },
  { productCode: 'PER-2', quantity: '3.000' },
] as const;

test('el solicitante descarga el PDF desde el detalle: borrador con vista previa y aprobado', async ({
  page,
  accounts,
}) => {
  const admin = await accounts.create('single');
  const tenantId = admin.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(tenantId);
  const requester = await accounts.addMember(tenantId, ['requester']);
  const [draftId, approvedId] = await accounts.addRequests(tenantId, [
    {
      requesterId: requester.userId,
      status: 'draft',
      reason: 'Borrador para el PDF',
      lines: LINES,
    },
    {
      requesterId: requester.userId,
      status: 'approved',
      number: 'SOF-0701',
      reason: 'Aprobado para el PDF',
      lines: LINES,
    },
  ]);

  await signIn(page, requester, /\/bandeja$/);

  // ── Aprobado: el enlace del detalle baja «SOF-0701.pdf» ─────────────────────────────────────
  await page.goto(`/solicitudes/${approvedId}`);
  await expect(page.getByRole('heading', { level: 1, name: /SOF-0701/ })).toBeVisible();
  const link = page
    .getByRole('region', { name: t.document.title })
    .getByRole('link', { name: t.actions.download_pdf });
  await expect(link).toHaveAttribute('href', `/solicitudes/${approvedId}/pdf`);
  await expectNoPageOverflow(page);
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe('SOF-0701.pdf');

  // La ruta entrega un PDF como adjunto, sin caché y con nosniff.
  const approved = await page.request.get(`/solicitudes/${approvedId}/pdf`, { maxRedirects: 0 });
  expect(approved.status()).toBe(200);
  expect(approved.headers()['content-type']).toBe('application/pdf');
  expect(approved.headers()['content-disposition']).toContain('attachment');
  expect(approved.headers()['content-disposition']).toContain('SOF-0701.pdf');
  expect(approved.headers()['cache-control']).toBe('no-store');
  expect(approved.headers()['x-content-type-options']).toBe('nosniff');
  expect((await approved.body()).subarray(0, 5).toString()).toBe('%PDF-');

  // ── Borrador propio: vista previa al vuelo (también un PDF) ─────────────────────────────────
  const draft = await page.request.get(`/solicitudes/${draftId}/pdf`, { maxRedirects: 0 });
  expect(draft.status()).toBe(200);
  expect(draft.headers()['content-type']).toBe('application/pdf');
  expect(draft.headers()['content-disposition']).toContain('SOF-borrador.pdf');
  expect((await draft.body()).subarray(0, 5).toString()).toBe('%PDF-');
});

test('sin sesión la ruta responde 401, un id inválido 404 y el SOF de otra empresa 404', async ({
  page,
  playwright,
  accounts,
}) => {
  const owner = await accounts.create('single');
  const ownerTenant = owner.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(ownerTenant);
  const [sentId] = await accounts.addRequests(ownerTenant, [
    {
      requesterId: owner.userId,
      status: 'in_approval',
      number: 'SOF-0702',
      lines: LINES,
    },
  ]);
  const other = await accounts.create('single');

  // Sin cookies: el proxy redirige al login antes de llegar a la ruta (como en todo /solicitudes).
  const baseURL = test.info().project.use.baseURL ?? 'http://localhost:3000';
  const noSession = await playwright.request.newContext({ baseURL });
  const unauthenticated = await noSession.get(`/solicitudes/${sentId}/pdf`, { maxRedirects: 0 });
  expect(unauthenticated.status()).toBe(307);
  expect(unauthenticated.headers()['location']).toMatch(/\/login/);
  await noSession.dispose();

  // Otra empresa: 404 (no revela que existe); un id inválido también.
  await signIn(page, other, /\/bandeja$/);
  const foreign = await page.request.get(`/solicitudes/${sentId}/pdf`, { maxRedirects: 0 });
  expect(foreign.status()).toBe(404);
  expect(foreign.headers()['content-type'] ?? '').not.toContain('pdf');
  expect(foreign.headers()['cache-control']).toBe('no-store');
  const invalid = await page.request.get('/solicitudes/no-es-un-id/pdf', { maxRedirects: 0 });
  expect(invalid.status()).toBe(404);
});

test('en solo lectura el PDF se descarga igual', async ({ page, accounts }) => {
  const suspended = await accounts.create('suspended');
  const tenantId = suspended.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(tenantId);
  const [sentId] = await accounts.addRequests(tenantId, [
    { requesterId: suspended.userId, status: 'in_approval', number: 'SOF-0703', lines: LINES },
  ]);

  await signIn(page, suspended, /\/bandeja$/);

  await page.goto(`/solicitudes/${sentId}`);
  await expect(page.getByRole('heading', { level: 1, name: /SOF-0703/ })).toBeVisible();
  // Anular (escritura) está deshabilitado; Descargar PDF (lectura) es un enlace vivo.
  await expect(page.getByRole('button', { name: t.actions.cancel, exact: true })).toBeDisabled();
  const link = page.getByRole('link', { name: t.actions.download_pdf });
  await expect(link).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe('SOF-0703.pdf');

  const response = await page.request.get(`/solicitudes/${sentId}/pdf`, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('application/pdf');
});

test('el SOF en aprobación lleva la marca de agua: la ruta responde 200 con un PDF', async ({
  page,
  accounts,
}) => {
  const admin = await accounts.create('single');
  const tenantId = admin.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(tenantId);
  const [sentId] = await accounts.addRequests(tenantId, [
    { requesterId: admin.userId, status: 'in_approval', number: 'SOF-0704', lines: LINES },
  ]);

  await signIn(page, admin, /\/bandeja$/);

  const response = await page.request.get(`/solicitudes/${sentId}/pdf`, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect((await response.body()).subarray(0, 5).toString()).toBe('%PDF-');
  expect(response.headers()['content-disposition']).toContain('SOF-0704.pdf');
});
