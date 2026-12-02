// Tabla de stock actual (E6-H2, inventory.manage): la página de productos del catálogo (todos,
// activos o no, por código) cruzada con el saldo del almacén por defecto. Un producto sin fila de
// saldo sale con `stock: null`; un tenant sin almacén por defecto, todos en null.
import type { z } from 'zod';

import { requirePermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';
import { isDomainError } from '@/shared/errors';

import type { inputSchema, outputSchema } from '../contracts/list-stock';
import { formatQuantity, parseQuantity } from '../domain/quantity';

import type { InventoryDeps } from './ports';

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

async function levelsOf(
  ctx: Ctx,
  productIds: readonly string[],
  deps: Pick<InventoryDeps, 'stock' | 'catalog'>,
): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map();
  let warehouseId: string;
  try {
    warehouseId = await deps.catalog.defaultWarehouseId(ctx);
  } catch (error) {
    if (isDomainError(error) && error.code === 'NOT_FOUND') return new Map();
    throw error;
  }
  const levels = await deps.stock.levels(ctx.tenantId, warehouseId, productIds);
  return new Map(
    levels.map((level) => [level.productId, formatQuantity(parseQuantity(level.quantity))]),
  );
}

export async function listStock(
  ctx: Ctx,
  input: Input,
  deps: Pick<InventoryDeps, 'stock' | 'catalog'>,
): Promise<Output> {
  requirePermission(ctx, 'inventory.manage');
  const { items, total } = await deps.catalog.listProducts(ctx, {
    q: input.q,
    page: input.page,
    pageSize: input.pageSize,
  });
  const levels = await levelsOf(
    ctx,
    items.map((item) => item.id),
    deps,
  );
  return {
    items: items.map((item) => ({ ...item, stock: levels.get(item.id) ?? null })),
    total,
    page: input.page,
    pageSize: input.pageSize,
  };
}
