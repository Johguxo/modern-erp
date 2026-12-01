// Rótulos (id, código y nombre) de productos por id, activos o no, para listados de otros módulos
// (E6-H2). Solo los del tenant: un id ajeno no aparece.
import { requireAnyPermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';

import type { ProductDeps } from './ports';

export interface ProductLabel {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export async function listProductLabels(
  ctx: Ctx,
  input: { readonly productIds: readonly string[] },
  deps: Pick<ProductDeps, 'products'>,
): Promise<ProductLabel[]> {
  requireAnyPermission(ctx, ['catalog.manage', 'inventory.manage']);
  const ids = [...new Set(input.productIds)];
  if (ids.length === 0) return [];
  const found = await deps.products.findByIds(ctx.tenantId, ids);
  return found.map(({ id, code, name }) => ({ id, code, name }));
}
