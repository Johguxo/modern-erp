// Saldo de un almacén (por defecto, el almacén por defecto) para hasta 50 productos.
// Solo lectura: lo usan quien administra inventario o catálogo, quien crea o corrige SOF
// y quien entrega.
import type { z } from 'zod';

import { requireAnyPermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';
import { NotFoundError, ValidationError } from '@/shared/errors';

import { MAX_PRODUCTS, type inputSchema, type outputSchema } from '../contracts/get-stock-levels';
import { formatQuantity, parseQuantity } from '../domain/quantity';

import type { InventoryDeps } from './ports';

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

export async function getStockLevels(
  ctx: Ctx,
  input: Input,
  deps: Pick<InventoryDeps, 'stock' | 'catalog'>,
): Promise<Output> {
  requireAnyPermission(ctx, [
    'inventory.manage',
    'catalog.manage',
    'requests.create',
    'requests.correct_line',
    'requests.deliver',
  ]);
  const productIds = [...new Set(input.productIds)];
  if (productIds.length > MAX_PRODUCTS) {
    throw new ValidationError({
      message: 'Too many products',
      fieldErrors: { productIds: ['max'] },
    });
  }
  let warehouseId: string;
  if (input.warehouseId) {
    // La FK no mira el tenant: el almacén pedido debe ser del tenant del ctx.
    if (!(await deps.catalog.warehouseExists(ctx, input.warehouseId))) {
      throw new NotFoundError({
        reason: 'warehouse_not_found',
        message: 'Warehouse not found in tenant',
      });
    }
    warehouseId = input.warehouseId;
  } else {
    warehouseId = await deps.catalog.defaultWarehouseId(ctx);
  }
  if (productIds.length === 0) return { warehouseId, levels: [] };
  const levels = await deps.stock.levels(ctx.tenantId, warehouseId, productIds);
  return {
    warehouseId,
    levels: levels.map((level) => ({
      productId: level.productId,
      quantity: formatQuantity(parseQuantity(level.quantity)),
    })),
  };
}
