// Anotar la entrega de un SOF en la línea de tiempo de aprobación (E6-H3). Corre dentro de la
// transacción de la entrega, con la solicitud ya bloqueada: bloquea la última instancia (siempre
// después de la solicitud y de los saldos) y escribe el evento `delivered`. Un SOF aprobado
// sembrado no tiene instancia: el evento queda sin ella. No cierra ni cambia pasos: la ronda ya
// estaba aprobada.
import type { Ctx } from '@/shared/context';

import type { ApprovalEngineDeps } from './ports';

export interface RecordDeliveryInput {
  readonly requestId: string;
  readonly warehouseId: string;
  /** Productos que quedaron con saldo negativo tras la salida. */
  readonly negativeProductIds: readonly string[];
  /** Saldo final (texto, 3 decimales) de cada uno de esos productos. */
  readonly negativeBalances: Readonly<Record<string, string>>;
}

export async function recordDelivery(
  ctx: Ctx,
  input: RecordDeliveryInput,
  deps: ApprovalEngineDeps,
): Promise<{ readonly eventId: string }> {
  const latest = await deps.instances.lockLatest(ctx.tenantId, input.requestId);
  const event = await deps.events.append(ctx.tenantId, {
    requestId: input.requestId,
    instanceId: latest?.id ?? null,
    stepId: null,
    type: 'delivered',
    actorUserId: ctx.userId,
    comment: null,
    data: {
      ...(latest ? { round: latest.round } : {}),
      warehouseId: input.warehouseId,
      negativeProductIds: [...input.negativeProductIds],
      negativeBalances: { ...input.negativeBalances },
    },
  });
  return { eventId: event.id };
}
