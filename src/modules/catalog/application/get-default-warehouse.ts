// Almacén por defecto del cliente (en el MVP hay uno solo; lo crea el alta del tenant). Además de
// quien lee el catálogo, lo necesitan quienes mueven stock (inventory: stock inicial y entrega).
import { requireAnyPermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';
import { NotFoundError } from '@/shared/errors';

import type { WarehouseDeps, WarehouseView } from './ports';

export async function getDefaultWarehouse(ctx: Ctx, deps: WarehouseDeps): Promise<WarehouseView> {
  requireAnyPermission(ctx, [
    'catalog.manage',
    'requests.create',
    'requests.correct_line',
    'requests.deliver',
    'inventory.manage',
  ]);
  const warehouse = await deps.warehouses.findDefault(ctx.tenantId);
  if (!warehouse) throw new NotFoundError({ message: 'Default warehouse not found' });
  return warehouse;
}
