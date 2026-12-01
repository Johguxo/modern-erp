import { notFound } from 'next/navigation';

import { withTenant } from '@/db';
import { createInventoryDeps, listStock } from '@/modules/inventory';
import { listStockContract } from '@/modules/inventory/contracts';
import { hasPermission } from '@/shared/authorization';

import { readOnlyCatalogExtras } from '../../../_lib/catalog';
import { requireCtx } from '../../../_lib/session';
import { redirectIfOutOfRange } from '../_catalog/redirect-out-of-range';

import { parseStockParams } from './stock-params';
import { StockView } from './stock-view';

// Stock actual (E6-H2). Sin inventory.manage → 404 (no revela que existe).
export default async function StockPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { ctx } = await requireCtx();
  if (!hasPermission(ctx, 'inventory.manage')) notFound();

  const params = parseStockParams(await searchParams);
  const page = await withTenant(ctx, (tx) =>
    listStock(
      ctx,
      listStockContract.inputSchema.parse(params),
      createInventoryDeps(tx, readOnlyCatalogExtras()),
    ),
  );
  redirectIfOutOfRange('/configuracion/stock', { ...params, status: 'all' }, page.total);
  return (
    <StockView items={page.items} total={page.total} params={params} readOnly={ctx.readOnly} />
  );
}
