// Textos del diálogo «Registrar entrega» (E6-H3), sin React: qué productos se advierten y cómo se
// escribe «actual → después».
import type { z } from 'zod';

import type { getDeliveryPreviewContract } from '@/modules/requests/contracts';
import { isDomainError } from '@/shared/errors';
import { formatQuantity } from '@/ui/format/quantity';
import { messages } from '@/ui/messages/es-PE';

export type DeliveryPreviewView = z.output<typeof getDeliveryPreviewContract.outputSchema>;

const t = messages.requests.detail.deliver;

export type DeliveryPreviewItem = DeliveryPreviewView['items'][number];

/** Los productos que quedarían con saldo negativo, en el orden de la vista previa. */
export function negativeItems(
  preview: Pick<DeliveryPreviewView, 'items'> | null,
): DeliveryPreviewItem[] {
  return preview ? preview.items.filter((item) => item.negative) : [];
}

/** «12 → −2»; un producto sin fila de saldo muestra «— → −2». */
export function balanceText(item: Pick<DeliveryPreviewItem, 'current' | 'after'>): string {
  return t.balance(
    item.current === null ? messages.stock.noStock : formatQuantity(item.current),
    formatQuantity(item.after),
  );
}

/** ¿Quien mira fue quien registró la entrega? Sin evento `delivery` hecho, no. */
export function deliveredByViewer(
  timeline: readonly { kind: string; state: string; actorId: string | null }[],
  userId: string,
): boolean {
  return timeline.some(
    (item) => item.kind === 'delivery' && item.state === 'done' && item.actorId === userId,
  );
}

/** Tras un conflicto o un cambio de estado el diálogo ofrece «Recargar» en vez de reintentar. */
export function shouldReload(error: { code: string; reason?: string }): boolean {
  return error.code === 'CONFLICT' || error.code === 'INVALID_TRANSITION';
}

/**
 * Errores con los que la página sigue sin vista previa en vez de romper el detalle: el SOF no tiene
 * líneas activas o dejó de poder entregarse entre la carga del detalle y la de la vista previa.
 */
export function isNoPreviewError(error: unknown): boolean {
  return (
    isDomainError(error) &&
    ((error.code === 'VALIDATION' && error.reason === 'no_active_lines') ||
      error.code === 'INVALID_TRANSITION')
  );
}
