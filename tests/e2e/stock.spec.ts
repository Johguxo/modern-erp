// E6-H2 (parte A) · Tabla de stock actual en /configuracion/stock: el ítem «Stock» del menú, la tabla
// con el saldo del almacén por defecto («—» si no hay saldo), la búsqueda sin ver datos de otro
// tenant y el «no encontrada» para quien no tiene inventory.manage.
// Inicios de sesión por proyecto: admin 1, solicitante 1.
import type { Page } from '@playwright/test';

import { messages } from '../../src/ui/messages/es-PE';

import { expect, signIn, test } from './fixtures/auth';

const t = messages.stock;

/** El menú visible según el ancho: lateral en escritorio, panel en el celular. */
async function openMenu(page: Page) {
  const isMobile = (page.viewportSize()?.width ?? 1280) < 768;
  if (isMobile) {
    await page.getByRole('button', { name: messages.nav.openMenu }).click();
    return page.getByRole('dialog');
  }
  return page.locator('aside');
}

const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });

test('el admin ve el stock de todos los productos y los busca', async ({ page, accounts }) => {
  const admin = await accounts.create('single');
  const other = await accounts.create('single');
  const tenantId = admin.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(tenantId);
  await accounts.addStock(tenantId, 'FIL-1', '14');
  const otherId = other.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(otherId);
  await accounts.addProduct(otherId, 'AJ-1', 'Producto ajeno');
  await signIn(page, admin, /\/bandeja$/);

  // El ítem «Stock» del menú lleva a la tabla.
  const menu = await openMenu(page);
  await menu.getByRole('link', { name: messages.nav.stock }).click();
  await expect(page).toHaveURL(/\/configuracion\/stock$/);
  await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible();

  // Todos los productos, por código: con saldo, y «—» cuando no tienen saldo (no es cero).
  await expect(rowOf(page, 'FIL-1')).toContainText('14');
  await expect(rowOf(page, 'FIL-1')).not.toContainText(t.noStock);
  await expect(rowOf(page, 'PER-2')).toContainText(t.noStock);
  await expect(rowOf(page, 'SIN-3')).toContainText(t.noStock);
  await expect(rowOf(page, 'FIL-1')).toContainText('UND');
  // El producto de otro tenant no aparece.
  await expect(page.getByText('AJ-1')).toHaveCount(0);

  // Buscar por código o por nombre.
  const search = page.getByLabel(messages.catalog.search, { exact: true });
  await search.fill('PER-2');
  await expect(page).toHaveURL(/q=PER-2/);
  await expect(rowOf(page, 'PER-2')).toBeVisible();
  await expect(rowOf(page, 'FIL-1')).toHaveCount(0);
  await search.fill('filtro');
  await expect(rowOf(page, 'FIL-1')).toBeVisible();
  await expect(rowOf(page, 'PER-2')).toHaveCount(0);

  // Sin coincidencias → «Sin resultados».
  await search.fill('zzz');
  await expect(page.getByText(messages.catalog.noResultsTitle)).toBeVisible();
  await expect(page.getByText('AJ-1')).toHaveCount(0);
});

test('un usuario sin inventory.manage no ve el ítem y recibe "no encontrada"', async ({
  page,
  accounts,
}) => {
  const admin = await accounts.create('single');
  const requester = await accounts.addMember(admin.tenants[0]?.id ?? '', ['requester']);
  await signIn(page, requester, /\/bandeja$/);

  const menu = await openMenu(page);
  await expect(menu.getByRole('link', { name: messages.nav.stock })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.goto('/configuracion/stock');
  // Soft 404 conocido (como el resto de /configuracion): el código HTTP es 200.
  await expect(page.getByText(messages.states.notFoundTitle)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: t.title })).toHaveCount(0);
});
