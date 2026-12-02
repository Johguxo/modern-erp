// E6-H1 · El buscador del catálogo del editor de SOF muestra el stock del almacén por defecto:
// «Stock: 14» para un producto con saldo y «Stock: —» para uno sin saldo registrado (no es cero).
// Inicios de sesión por proyecto: 1.
import { messages } from '../../src/ui/messages/es-PE';

import { expect, signIn, test } from './fixtures/auth';

const t = messages.requests;

test('el buscador muestra el stock del producto o «—» si no tiene saldo', async ({
  page,
  accounts,
}) => {
  const admin = await accounts.create('single');
  const tenantId = admin.tenants[0]?.id ?? '';
  await accounts.addRequestCatalog(tenantId);
  await accounts.addStock(tenantId, 'FIL-1', '14');
  const requester = await accounts.addMember(tenantId, ['requester']);

  await signIn(page, requester, /\/bandeja$/);
  await page.goto('/solicitudes/nueva');
  await expect(page.getByRole('heading', { name: t.catalog.title })).toBeVisible();

  const results = page.getByRole('list', { name: t.catalog.results });
  const filter = results.getByRole('listitem').filter({ hasText: 'FIL-1' });
  const noStock = results.getByRole('listitem').filter({ hasText: 'SIN-3' });

  await expect(filter).toContainText(t.catalog.stock('14'));
  await expect(filter).not.toContainText(t.catalog.stock(null));
  await expect(noStock).toContainText(t.catalog.stock(null));

  // La búsqueda por texto conserva el stock.
  await page.getByLabel(t.catalog.search).fill('FIL-1');
  await expect(results.getByRole('listitem')).toHaveCount(1);
  await expect(results.getByRole('listitem').first()).toContainText(t.catalog.stock('14'));
});
