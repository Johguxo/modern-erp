// E7-H2 · Aislamiento contra la demo sembrada (`pnpm db:seed`): un usuario de «Empresa prueba» no ve
// nada de «Genrent (demo)»: ni en las listas (bandeja, productos, usuarios) ni por URL directa
// (detalle y /editar muestran «no encontrada»; /pdf responde 404). Solo lee: no escribe en el seed.
// Inicios de sesión por proyecto: 1 (las cookies se reutilizan en cada prueba).
import { expect, test, type BrowserContext } from '@playwright/test';

import { messages } from '../../src/ui/messages/es-PE';

import { signInThroughUi } from './fixtures/auth';
import { loadDemo, pruebaAccount, type Demo } from './fixtures/demo';

type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>;

const FOREIGN_PRODUCT = 'FLT-9009';
const FOREIGN_USER = 'ana.torres@demo.linkus.pe';

let demo: Demo;
let cookies: Cookies;

test.beforeAll(async ({ browser }) => {
  demo = await loadDemo();
  const admin = pruebaAccount('admin');
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInThroughUi(page, admin.email, admin.password);
  await expect(page).toHaveURL(/\/bandeja$/);
  cookies = await context.cookies();
  await context.close();
});

test.beforeEach(async ({ context }) => {
  await context.addCookies(cookies);
});

test('la bandeja de Empresa prueba no lista ningún SOF de Genrent', async ({ page }) => {
  await page.goto('/bandeja');
  await expect(page.getByRole('heading', { level: 1, name: messages.inbox.title })).toBeVisible();
  // Sus propios SOF sí están: el SOF-0001 de la demo de Empresa prueba.
  await expect(page.locator('main').getByText(demo.pruebaRequest.number).first()).toBeVisible();
  const text = await page.locator('main').innerText();
  for (const request of demo.genrentRequests) expect(text).not.toContain(request.number);

  // Control positivo: la búsqueda sí encuentra un SOF propio...
  await page.goto(`/bandeja?q=${demo.pruebaRequest.number}`);
  await expect(page.locator('tbody').getByText(demo.pruebaRequest.number).first()).toBeVisible();
  // ...y buscar un número de Genrent no devuelve nada.
  await page.goto('/bandeja?q=SOF-0142');
  await expect(page.getByText(messages.inbox.noResultsTitle)).toBeVisible();
  await expect(page.locator('tbody').getByText('SOF-0142')).toHaveCount(0);
});

test.describe('SOF de Genrent por URL directa', () => {
  test.slow();

  test('el detalle no existe para Empresa prueba', async ({ page }) => {
    expect(demo.genrentRequests.length).toBeGreaterThan(0);
    for (const request of demo.genrentRequests) {
      await page.goto(`/solicitudes/${request.id}`);
      await expect(page.getByText(messages.states.notFoundTitle)).toBeVisible();
      await expect(page.getByText(request.number)).toHaveCount(0);
    }
  });

  test('el editor no existe para Empresa prueba', async ({ page }) => {
    for (const request of demo.genrentRequests) {
      await page.goto(`/solicitudes/${request.id}/editar`);
      await expect(page.getByText(messages.states.notFoundTitle)).toBeVisible();
      await expect(page.getByText(request.number)).toHaveCount(0);
    }
  });

  test('el PDF responde 404 para Empresa prueba', async ({ page }) => {
    for (const request of demo.genrentRequests) {
      const pdf = await page.request.get(`/solicitudes/${request.id}/pdf`, { maxRedirects: 0 });
      expect(pdf.status()).toBe(404);
      expect(pdf.headers()['content-type'] ?? '').not.toContain('pdf');
    }
  });
});

test('los productos de Empresa prueba no incluyen los de Genrent', async ({ page }) => {
  expect(demo.genrentProductCodes).toContain(FOREIGN_PRODUCT);
  await page.goto('/configuracion/productos');
  await expect(page.locator('main').getByText('PRB-001').first()).toBeVisible();
  const text = await page.locator('main').innerText();
  for (const code of demo.genrentProductCodes) expect(text).not.toContain(code);

  await page.goto(`/configuracion/productos?q=${FOREIGN_PRODUCT}`);
  // La página cargó y no hay coincidencias (estado vacío de búsqueda), no una pantalla en blanco.
  await expect(page.getByText(messages.catalog.noResultsTitle)).toBeVisible();
  await expect(page.getByText(FOREIGN_PRODUCT)).toHaveCount(0);
});

test('los usuarios de Empresa prueba no incluyen a los de Genrent', async ({ page }) => {
  expect(demo.genrentUserEmails).toContain(FOREIGN_USER);
  await page.goto('/configuracion/usuarios');
  await expect(page.locator('main').getByText(pruebaAccount('admin').email).first()).toBeVisible();
  const text = await page.locator('main').innerText();
  for (const email of demo.genrentUserEmails) expect(text).not.toContain(email);
});
