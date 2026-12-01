// E6-H2 (parte B) · Importar el stock inicial desde Excel/CSV en /configuracion/stock: plantilla,
// vista previa con errores (código inexistente y coma decimal), confirmar y ver «Registrados 1»,
// el stock en la tabla y en el buscador del SOF, volver a importar (ya tiene stock) y el «no
// encontrada» para quien no tiene inventory.manage. El worker procesa el trabajo.
// Inicios de sesión por proyecto: admin 1, solicitante 1.
import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { messages } from '../../src/ui/messages/es-PE';

import { expect, signIn, test } from './fixtures/auth';

const t = messages.stock;
const imp = t.importer;

const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
const card = (page: Page, label: string) => page.locator('dl > div').filter({ hasText: label });

/** Sin scroll horizontal de la página (la tabla se desplaza dentro de su contenedor). */
async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('el admin importa el stock inicial: plantilla, errores, resultado, stock visible y reimportación', async ({
  page,
  accounts,
}) => {
  const admin = await accounts.create('single');
  await accounts.addRequestCatalog(admin.tenants[0]?.id ?? '');
  await signIn(page, admin, /\/bandeja$/);
  await page.goto('/configuracion/stock');
  await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible();
  await expect(rowOf(page, 'FIL-1')).toContainText(t.noStock);

  await page.getByRole('button', { name: t.import }).click();
  const dialog = page.getByRole('dialog');
  const inDialog = (text: string) => dialog.getByRole('row').filter({ hasText: text });
  await expect(dialog.getByRole('heading', { name: imp.title })).toBeVisible();
  // Avisa que no hay forma de corregir el stock inicial después.
  await expect(dialog.getByText(imp.description)).toContainText('no se puede corregir');
  await expectNoPageOverflow(page);

  // La plantilla se descarga como .xlsx.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('link', { name: imp.downloadTemplate }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('plantilla-stock.xlsx');
  expect(
    readFileSync(await download.path())
      .subarray(0, 2)
      .toString('latin1'),
  ).toBe('PK');

  // CSV con punto y coma: FIL-1 es válida; GHOST-1 no existe; PER-2 usa coma decimal.
  const csv = ['codigo;cantidad', 'FIL-1;14', 'GHOST-1;5', 'PER-2;1,5', ''].join('\n');
  await expect(dialog.getByRole('button', { name: imp.review })).toBeDisabled();
  await dialog
    .getByLabel(imp.fileLabel)
    .setInputFiles({ name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await dialog.getByRole('button', { name: imp.review }).click();

  // Vista previa: totales y los dos errores, cada uno con su texto.
  await expect(dialog.getByText(imp.previewTotals(3, 1, 2))).toBeVisible();
  await expect(inDialog('GHOST-1')).toContainText(
    `${imp.fields.code}: ${imp.rowReasons.product_not_found()}`,
  );
  await expect(inDialog('PER-2')).toContainText(
    `${imp.fields.quantity}: ${imp.rowReasons.quantity_comma()}`,
  );
  await expectNoPageOverflow(page);

  // Confirmar: el worker registra el único movimiento válido y la página de resultado se actualiza sola.
  await dialog.getByRole('button', { name: imp.confirm }).click();
  await expect(page).toHaveURL(/\/configuracion\/stock\/importaciones\/[0-9a-f-]{36}$/);
  await expect(card(page, imp.job.cards.recorded)).toContainText('1', { timeout: 30_000 });
  await expect(card(page, imp.job.cards.failed)).toContainText('2');
  await expect(page.getByText(messages.status.import_completed)).toBeVisible();
  await expect(rowOf(page, 'GHOST-1')).toContainText(imp.rowReasons.product_not_found());
  await expect(rowOf(page, 'PER-2')).toContainText(imp.rowReasons.quantity_comma());
  await expectNoPageOverflow(page);

  // La tabla de stock muestra 14 para FIL-1 y «—» para el resto.
  await page.getByRole('link', { name: imp.job.back }).click();
  await expect(page).toHaveURL(/\/configuracion\/stock$/);
  await expect(rowOf(page, 'FIL-1')).toContainText('14');
  await expect(rowOf(page, 'FIL-1')).not.toContainText(t.noStock);
  await expect(rowOf(page, 'PER-2')).toContainText(t.noStock);

  // El buscador del SOF muestra el mismo stock.
  await page.goto('/solicitudes/nueva');
  const results = page.getByRole('list', { name: messages.requests.catalog.results });
  await expect(results.getByRole('listitem').filter({ hasText: 'FIL-1' })).toContainText(
    messages.requests.catalog.stock('14'),
  );

  // Volver a importar el mismo producto: ya tiene stock y no queda nada válido para confirmar.
  await page.goto('/configuracion/stock');
  await page.getByRole('button', { name: t.import }).click();
  await dialog.getByLabel(imp.fileLabel).setInputFiles({
    name: 'stock.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['codigo;cantidad', 'FIL-1;99', ''].join('\n')),
  });
  await dialog.getByRole('button', { name: imp.review }).click();
  await expect(dialog.getByText(imp.previewTotals(1, 0, 1))).toBeVisible();
  await expect(inDialog('FIL-1')).toContainText(imp.rowReasons.already_has_stock());
  await expect(dialog.getByText(imp.noValidRows)).toBeVisible();
  await expect(dialog.getByRole('button', { name: imp.confirm })).toBeDisabled();
});

test('un usuario sin inventory.manage no ve la plantilla ni el resultado de una importación', async ({
  page,
  accounts,
}) => {
  const admin = await accounts.create('single');
  const requester = await accounts.addMember(admin.tenants[0]?.id ?? '', ['requester']);
  await signIn(page, requester, /\/bandeja$/);

  // La plantilla y la página de resultado no existen para él.
  const template = await page.request.get('/configuracion/stock/plantilla');
  expect(template.status()).toBe(404);
  const result = await page.goto(
    '/configuracion/stock/importaciones/00000000-0000-4000-8000-000000000000',
  );
  // Soft 404 conocido (como el resto de /configuracion): el código HTTP es 200.
  expect(result?.status()).toBe(200);
  await expect(page.getByText(messages.states.notFoundTitle)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: imp.job.title })).toHaveCount(0);
});

test('en solo lectura el botón de importar está deshabilitado', async ({ page, accounts }) => {
  const admin = await accounts.create('suspended');
  await accounts.addRequestCatalog(admin.tenants[0]?.id ?? '');
  await signIn(page, admin, /\/bandeja$/);
  await page.goto('/configuracion/stock');

  await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible();
  await expect(page.getByRole('button', { name: t.import })).toBeDisabled();
});
