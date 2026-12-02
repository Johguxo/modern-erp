// E6-H3 · Registrar la entrega de un SOF aprobado, en escritorio y en celular (390×844): el flujo
// completo (crear → aprobar ×2 → entregar con la advertencia de stock negativo → ver el stock
// reducido), el solicitante sin el botón, el botón deshabilitado en solo lectura y sin scroll
// horizontal con el diálogo abierto.
// Inicios de sesión por proyecto: prueba 1 → 4, prueba 2 → 1, prueba 3 → 1, prueba 4 → 1.
import type { Page } from '@playwright/test';

import { messages } from '../../src/ui/messages/es-PE';

import { expect, signIn, test, type Account, type Accounts } from './fixtures/auth';

const t = messages.requests.detail;
const deliver = t.deliver;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const timeline = (page: Page) => page.getByRole('complementary', { name: t.timeline.title });
const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
// El signo menos puede salir como «-» o como «−» según el formato regional.
const minus = (value: number) => new RegExp(`[-−]${value}(?!\\d)`);
// En el diálogo, el saldo «después» va tras la flecha: no confundir con el dígito del código.
const afterArrow = (value: number) => new RegExp(`→\\s*[-−]${value}(?!\\d)`);
// En la tabla de stock, el saldo es la última celda de la fila.
const balanceCell = (page: Page, code: string) => rowOf(page, code).getByRole('cell').last();
// La cabecera del detalle del SOF (la que tiene las migas), no otro `header` de la página.
const detailHeader = (page: Page) =>
  page.locator('header').filter({ has: page.getByRole('navigation', { name: t.breadcrumbLabel }) });

/** Sin scroll horizontal de la página. */
async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Cambia de usuario en la misma página: borra la sesión y entra de nuevo. */
async function switchTo(page: Page, account: Account) {
  await page.context().clearCookies();
  await signIn(page, account, /\/bandeja$/);
}

/** Empresa con catálogo y los tres roles de la ruta estándar (almacén también entrega). */
async function seedTenant(accounts: Accounts) {
  const admin = await accounts.create('single');
  const tenantId = admin.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(tenantId);
  const requester = await accounts.addMember(tenantId, ['requester']);
  const warehouse = await accounts.addMember(tenantId, ['warehouse']);
  const manager = await accounts.addMember(tenantId, ['approver']);
  return { tenantId, requester, warehouse, manager };
}

test('crear, aprobar dos veces y entregar con la advertencia de stock negativo', async ({
  page,
  accounts,
}) => {
  // Flujo largo (cuatro inicios de sesión y varias pantallas): necesita más que el tiempo por defecto.
  test.slow();
  const { tenantId, requester, warehouse, manager } = await seedTenant(accounts);
  // FIL-1 tiene 1 en almacén y se piden 2 (queda en −1); PER-2 no tiene fila de saldo y se piden 3.
  await accounts.addStock(tenantId, 'FIL-1', '1');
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

  // El solicitante envía el borrador (el motor arma la ruta).
  await signIn(page, requester, /\/bandeja$/);
  await page.goto(`/solicitudes/${draftId}/editar`);
  await button(page, messages.requests.actions.submit).click();
  await expect(page).toHaveURL(/\/solicitudes\/[^/]+\?enviado=1$/);

  // Almacén aprueba el primer paso; gerencia, el segundo.
  await switchTo(page, warehouse);
  await page.goto(`/solicitudes/${draftId}`);
  await button(page, t.actions.approve).click();
  await page
    .getByRole('dialog', { name: t.decision.approve.title('SOF-0001') })
    .getByRole('button', { name: t.decision.approve.submit, exact: true })
    .click();
  await expect(page.getByText(t.decidedNotice.advanced('SOF-0001'))).toBeVisible();

  await switchTo(page, manager);
  await page.goto(`/solicitudes/${draftId}`);
  await button(page, t.actions.approve).click();
  await page
    .getByRole('dialog', { name: t.decision.approve.title('SOF-0001') })
    .getByRole('button', { name: t.decision.approve.submit, exact: true })
    .click();
  await expect(page.getByText(t.decidedNotice.approved('SOF-0001'))).toBeVisible();
  // Quien solo aprueba no registra entregas.
  await expect(button(page, t.actions.deliver)).toHaveCount(0);

  // Almacén abre el SOF aprobado: el botón está habilitado y sin la nota «se habilita pronto».
  await switchTo(page, warehouse);
  await page.goto(`/solicitudes/${draftId}`);
  await expect(page.getByRole('heading', { level: 1, name: /SOF-0001/ })).toBeVisible();
  await expect(page.getByText(t.actions.soon)).toHaveCount(0);
  const open = button(page, t.actions.deliver);
  await expect(open).toBeEnabled();
  await open.click();

  // El diálogo avisa que no se puede deshacer y lista los dos productos que quedarían negativos.
  const dialog = page.getByRole('dialog', { name: deliver.title('SOF-0001') });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('no se puede deshacer');
  const warning = dialog.getByRole('status');
  await expect(warning).toContainText(deliver.warningTitle(2));
  await expect(warning.getByRole('listitem')).toHaveCount(2);
  const filRow = warning.getByRole('listitem').filter({ hasText: 'FIL-1' });
  await expect(filRow).toContainText('Filtro de aceite');
  await expect(filRow).toContainText(afterArrow(1));
  // PER-2 no tiene fila de saldo: el actual se muestra como «—».
  const perRow = warning.getByRole('listitem').filter({ hasText: 'PER-2' });
  await expect(perRow).toContainText(`${messages.stock.noStock} →`);
  await expect(perRow).toContainText(afterArrow(3));
  await expectNoPageOverflow(page);

  // «Volver» cierra sin entregar.
  await dialog.getByRole('button', { name: deliver.back, exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(button(page, t.actions.deliver)).toBeVisible();

  // Registrar la entrega: aviso de éxito, estado «Entregada» y la línea de tiempo con la advertencia.
  await open.click();
  await dialog.getByRole('button', { name: deliver.submit, exact: true }).click();
  await expect(page).toHaveURL(/\?entregado=1$/);
  await expect(page.getByText(t.deliveredNotice('SOF-0001'))).toBeVisible();
  await expect(detailHeader(page)).toContainText(messages.status.delivered);
  await expect(button(page, t.actions.deliver)).toHaveCount(0);
  const delivery = timeline(page)
    .getByRole('listitem')
    .filter({ hasText: t.timeline.steps.delivery });
  await expect(delivery).toHaveCount(1);
  await expect(delivery).toContainText(t.timeline.states.done);
  await expect(delivery).toContainText(warehouse.fullName);
  await expect(delivery.locator('time')).toBeVisible();
  await expect(delivery).toContainText(t.timeline.deliveryNegatives(2));
  await expectNoPageOverflow(page);

  // El stock quedó reducido (y en negativo) en /configuracion/stock.
  await page.goto('/configuracion/stock');
  await expect(balanceCell(page, 'FIL-1')).toHaveText(minus(1));
  await expect(balanceCell(page, 'PER-2')).toHaveText(minus(3));
  await expect(balanceCell(page, 'SIN-3')).toHaveText(messages.stock.noStock);
});

test('el solicitante no ve el botón de entrega en su SOF aprobado', async ({ page, accounts }) => {
  const { tenantId, requester } = await seedTenant(accounts);
  const [approvedId] = await accounts.addRequests(tenantId, [
    {
      requesterId: requester.userId,
      status: 'approved',
      number: 'SOF-0701',
      lines: [{ productCode: 'FIL-1', quantity: '1.000' }],
    },
  ]);

  await signIn(page, requester, /\/bandeja$/);
  await page.goto(`/solicitudes/${approvedId}`);
  await expect(page.getByRole('heading', { level: 1, name: /SOF-0701/ })).toBeVisible();
  await expect(detailHeader(page)).toContainText(messages.status.approved);
  await expect(page.getByRole('button', { name: t.actions.deliver })).toHaveCount(0);
  await expect(page.getByText(t.actions.soon)).toHaveCount(0);
  await expectNoPageOverflow(page);
});

test('en solo lectura el botón Registrar entrega está deshabilitado', async ({
  page,
  accounts,
}) => {
  const suspended = await accounts.create('suspended');
  const tenantId = suspended.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(tenantId);
  const [approvedId] = await accounts.addRequests(tenantId, [
    {
      requesterId: suspended.userId,
      status: 'approved',
      number: 'SOF-0702',
      lines: [{ productCode: 'FIL-1', quantity: '1.000' }],
    },
  ]);

  await signIn(page, suspended, /\/bandeja$/);
  await page.goto(`/solicitudes/${approvedId}`);
  await expect(page.getByRole('heading', { level: 1, name: /SOF-0702/ })).toBeVisible();
  const open = button(page, t.actions.deliver);
  await expect(open).toBeDisabled();
  await open.click({ force: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('el diálogo de entrega no desborda la página (390 px en celular)', async ({
  page,
  accounts,
}) => {
  const { tenantId, requester, warehouse } = await seedTenant(accounts);
  // Sin saldo en el almacén: las dos líneas quedarían negativas.
  const [approvedId] = await accounts.addRequests(tenantId, [
    {
      requesterId: requester.userId,
      status: 'approved',
      number: 'SOF-0703',
      lines: [
        { productCode: 'FIL-1', quantity: '2.000' },
        { productCode: 'PER-2', quantity: '3.000' },
      ],
    },
  ]);

  await signIn(page, warehouse, /\/bandeja$/);
  await page.goto(`/solicitudes/${approvedId}`);
  await expect(page.getByRole('heading', { level: 1, name: /SOF-0703/ })).toBeVisible();
  await expectNoPageOverflow(page);
  const open = button(page, t.actions.deliver);
  expect((await open.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await open.click();

  const dialog = page.getByRole('dialog', { name: deliver.title('SOF-0703') });
  await expect(dialog.getByRole('status')).toContainText(deliver.warningTitle(2));
  await expectNoPageOverflow(page);
  const width = page.viewportSize()?.width ?? 1280;
  const box = await dialog.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
  expect(box?.x ?? 0).toBeGreaterThanOrEqual(0);
  await dialog.getByRole('button', { name: deliver.back, exact: true }).click();
  await expect(dialog).toBeHidden();
});
