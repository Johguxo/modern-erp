// E7-H2 · Accesibilidad básica con axe (WCAG 2.1 A y AA) en las pantallas 1–3 de la demo sembrada:
// la bandeja, el editor de un SOF nuevo y el detalle de SOF-0142, en escritorio y en celular. Falla
// con cualquier violación `serious` o `critical`. Solo lee: no escribe en el seed.
// Inicios de sesión por proyecto: 1 (las cookies se reutilizan en cada prueba).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { messages } from '../../src/ui/messages/es-PE';

import { signInThroughUi } from './fixtures/auth';
import { genrentAccount, genrentRequest, loadDemo, type Demo } from './fixtures/demo';

type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>;

let demo: Demo;
let cookies: Cookies;

test.beforeAll(async ({ browser }) => {
  demo = await loadDemo();
  const ana = genrentAccount('ana');
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInThroughUi(page, ana.email, ana.password);
  await expect(page).toHaveURL(/\/bandeja$/);
  cookies = await context.cookies();
  await context.close();
});

test.beforeEach(async ({ context }) => {
  await context.addCookies(cookies);
});

/** Corre axe con WCAG 2.0/2.1 A y AA y falla ante cualquier violación grave o crítica. */
async function expectNoSevereViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({
      rule: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.map((node) => ({
        target: node.target,
        summary: node.failureSummary,
      })),
    }));
  expect(severe, JSON.stringify(severe, null, 2)).toEqual([]);
}

test('la bandeja no tiene violaciones graves de accesibilidad', async ({ page }) => {
  await page.goto('/bandeja');
  await expect(page.getByRole('heading', { level: 1, name: messages.inbox.title })).toBeVisible();
  await expect(page.locator('tbody tr').first()).toBeVisible();
  await expectNoSevereViolations(page);
});

test('el editor de un SOF nuevo no tiene violaciones graves de accesibilidad', async ({ page }) => {
  await page.goto('/solicitudes/nueva');
  await expect(
    page.getByRole('heading', { level: 1, name: messages.requests.title }),
  ).toBeVisible();
  await expect(page.getByLabel(messages.requests.general.reason)).toBeVisible();
  await expectNoSevereViolations(page);
});

test('el detalle de SOF-0142 no tiene violaciones graves de accesibilidad', async ({ page }) => {
  const sof = genrentRequest(demo, 'SOF-0142');
  await page.goto(`/solicitudes/${sof.id}`);
  await expect(page.getByRole('heading', { level: 1, name: /SOF-0142/ })).toBeVisible();
  await expect(
    page.getByRole('complementary', { name: messages.requests.detail.timeline.title }),
  ).toBeVisible();
  await expectNoSevereViolations(page);
});
