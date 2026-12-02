// Rótulos de equipos, centros de costo y productos por id (activos o no) para mostrar en listados de
// otros módulos (la bandeja de requests) y para que inventory compruebe que un producto es del
// tenant. Solo lectura: basta cualquier permiso de solicitudes, de inventario o de catálogo, porque
// quien solo lee solicitudes también debe ver a qué equipo o área pertenecen.
import { requireAnyPermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';

import type { CostCenterDeps, EquipmentDeps, ProductDeps } from './ports';

export interface CatalogLabelsInput {
  readonly equipmentIds: readonly string[];
  readonly costCenterIds: readonly string[];
  /** Opcional: ausente equivale a ninguno. */
  readonly productIds?: readonly string[] | undefined;
}

export interface CatalogLabel {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export interface CatalogLabels {
  readonly equipment: CatalogLabel[];
  readonly costCenters: CatalogLabel[];
  readonly products: CatalogLabel[];
}

const unique = (ids: readonly string[]): string[] => [...new Set(ids)];
const toLabel = ({ id, code, name }: CatalogLabel): CatalogLabel => ({ id, code, name });

export async function getCatalogLabels(
  ctx: Ctx,
  input: CatalogLabelsInput,
  deps: Pick<EquipmentDeps, 'equipment'> &
    Pick<CostCenterDeps, 'costCenters'> &
    Pick<ProductDeps, 'products'>,
): Promise<CatalogLabels> {
  requireAnyPermission(ctx, [
    'catalog.manage',
    'requests.create',
    'requests.correct_line',
    'requests.read_own',
    'requests.read_all',
    'requests.deliver',
    'inventory.manage',
  ]);
  const productIds = unique(input.productIds ?? []);
  const [equipment, costCenters, products] = await Promise.all([
    deps.equipment.findByIds(ctx.tenantId, unique(input.equipmentIds)),
    deps.costCenters.findByIds(ctx.tenantId, unique(input.costCenterIds)),
    productIds.length === 0
      ? Promise.resolve([])
      : deps.products.findByIds(ctx.tenantId, productIds),
  ]);
  return {
    equipment: equipment.map(toLabel),
    costCenters: costCenters.map(toLabel),
    products: products.map(toLabel),
  };
}
