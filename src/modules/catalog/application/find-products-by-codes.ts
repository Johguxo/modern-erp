// Productos por código (activos o no), para que inventory valide un archivo de stock inicial
// (E6-H2). Solo lectura: basta quien administra el catálogo o el inventario.
import { requireAnyPermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';

import { normalizeCode } from '../domain/codes';

import type { ProductDeps } from './ports';

export interface ProductCodeMatch {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly unit: string;
  readonly active: boolean;
}

export async function findProductsByCodes(
  ctx: Ctx,
  input: { readonly codes: readonly string[] },
  deps: Pick<ProductDeps, 'products'>,
): Promise<ProductCodeMatch[]> {
  requireAnyPermission(ctx, ['catalog.manage', 'inventory.manage']);
  const codes = [...new Set(input.codes.map(normalizeCode).filter((code) => code !== ''))];
  const found = await deps.products.findByCodes(ctx.tenantId, codes);
  return found.map(({ id, code, name, unit, active }) => ({ id, code, name, unit, active }));
}
