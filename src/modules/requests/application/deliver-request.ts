// Registrar la entrega de un SOF aprobado (E6-H3, flujo §6). Todo en la transacción de withTenant:
//   1. permiso `requests.deliver`;
//   2. bloquea la solicitud (FOR UPDATE) y revisa que el usuario la vea (404 si no);
//   3. máquina de estados (409) y versión (409), en ese orden;
//   4. una SOLA llamada a `stock.deliver` con todas las líneas activas: el lote ordena los locks de
//      saldo por producto y dos entregas cruzadas no se bloquean en cruz;
//   5. pasa a `delivered` con `deliveredAt`, escribe el evento `delivered` (el motor, con los
//      productos que quedaron negativos), pide el PDF de la nueva versión y audita.
// Orden de locks: solicitud → saldos → última instancia. No envía correo. Si cualquier paso lanza,
// la transacción se revierte entera y no se programa el PDF.
import { recordAudit } from '@/modules/identity';
import { requirePermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';

import { assertCanDeliver, deliveryItems } from '../domain/delivery';

import type { DeliverDeps } from './ports';
import { assertVersion, lockVisibleRequest } from './request-access';
import { toRequestView, type RequestView } from './views';

export interface DeliverRequestInput {
  readonly id: string;
  readonly version: number;
}

export type DeliverRequestOutput = RequestView & { readonly negativeProductIds: string[] };

export async function deliverRequest(
  ctx: Ctx,
  input: DeliverRequestInput,
  deps: DeliverDeps,
): Promise<DeliverRequestOutput> {
  requirePermission(ctx, 'requests.deliver');

  const { request, lines } = await lockVisibleRequest(ctx, input.id, deps);
  const status = assertCanDeliver(request.status);
  assertVersion(request.version, input.version);
  const items = deliveryItems(lines);
  if (request.number === null) {
    // Un SOF aprobado siempre tiene número (check de la base): es un dato corrupto, no un error de uso.
    throw new Error(`Approved request ${request.id} has no number`);
  }

  const stock = await deps.stock.deliver(ctx, {
    requestId: request.id,
    requestNumber: request.number,
    warehouseId: request.warehouseId,
    lines: items.map((item) => ({
      lineId: item.lineId,
      productId: item.productId,
      quantity: item.quantity,
    })),
  });
  if (stock.replayed) {
    deps.logger.warn(
      { requestId: request.id, tenantId: ctx.tenantId },
      'Delivery stock movements were already registered',
    );
  }

  const delivered = await deps.requests.updateHeader(ctx.tenantId, request.id, request.version, {
    status,
    deliveredAt: deps.clock.now(),
  });

  await deps.deliveryLog.recordDelivered(ctx, {
    requestId: delivered.id,
    warehouseId: request.warehouseId,
    negativeProductIds: stock.negativeProductIds,
    negativeBalances: stock.negativeBalances,
  });

  // El PDF lleva ahora la entrega: se genera en el worker después del commit (ADR-009).
  deps.pdf.schedule(ctx, { requestId: delivered.id, version: delivered.version });

  await recordAudit(
    ctx,
    {
      action: 'request.delivered',
      entityType: 'request',
      entityId: delivered.id,
      data: {
        number: request.number,
        fromStatus: request.status,
        warehouseId: request.warehouseId,
        lineCount: items.length,
        negativeProductIds: [...stock.negativeProductIds],
      },
    },
    deps,
  );
  return { ...toRequestView(delivered, lines), negativeProductIds: [...stock.negativeProductIds] };
}
