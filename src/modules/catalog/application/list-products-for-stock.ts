// Productos (activos o no) para la tabla de stock actual (E6-H2). No pasa por `listMaster`: ese
// exige permisos de catálogo/solicitudes y oculta lo inactivo a quien no administra el catálogo.
// Aquí basta quien administra el catálogo o el inventario.
import { requireAnyPermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';
import type { Page } from '@/shared/pagination';

import type { ProductDeps, ProductView } from './ports';

export interface ListProductsForStockInput {
  readonly q: string | null;
  readonly page: number;
  readonly pageSize: number;
}

export async function listProductsForStock(
  ctx: Ctx,
  input: ListProductsForStockInput,
  deps: Pick<ProductDeps, 'products'>,
): Promise<Page<ProductView>> {
  requireAnyPermission(ctx, ['catalog.manage', 'inventory.manage']);
  const { items, total } = await deps.products.list(
    ctx.tenantId,
    { q: input.q, status: 'all' },
    { page: input.page, pageSize: input.pageSize },
  );
  return { items, total, page: input.page, pageSize: input.pageSize };
}
