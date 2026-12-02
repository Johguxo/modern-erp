// Vista previa de la entrega (E6-H3): los saldos del almacén del documento y cómo quedarían tras
// sacar las líneas activas. Solo lectura e informativa: la advertencia real queda en el evento
// `delivered` y `version` protege contra correcciones de línea entre la carga y el clic.
import { requirePermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';

import { assertCanDeliver, deliveryItems, projectDelivery } from '../domain/delivery';

import type { DeliveryPreviewDeps } from './ports';
import { findVisibleRequest } from './request-access';

export interface DeliveryPreviewItem {
  readonly productId: string;
  readonly productCode: string;
  readonly description: string;
  readonly unit: string;
  readonly requested: string;
  readonly current: string | null;
  readonly after: string;
  readonly negative: boolean;
}

export interface DeliveryPreview {
  readonly version: number;
  readonly warehouseId: string;
  readonly items: DeliveryPreviewItem[];
  readonly negativeCount: number;
}

export async function getDeliveryPreview(
  ctx: Ctx,
  input: { readonly id: string },
  deps: DeliveryPreviewDeps,
): Promise<DeliveryPreview> {
  requirePermission(ctx, 'requests.deliver');
  const { request, lines } = await findVisibleRequest(ctx, input.id, deps);
  assertCanDeliver(request.status);

  const items = deliveryItems(lines);
  const levels = await deps.stock.levels(ctx, {
    warehouseId: request.warehouseId,
    productIds: [...new Set(items.map((item) => item.productId))],
  });
  const projection = projectDelivery(items, levels);
  return {
    version: request.version,
    warehouseId: request.warehouseId,
    items: projection,
    negativeCount: projection.filter((item) => item.negative).length,
  };
}
