// Textos de la línea de tiempo del detalle (E4-H3), sin React: el título de cada ítem y la lista de
// aprobadores de un paso pendiente.
import type { TimelineItemView } from '@/modules/requests';
import { messages } from '@/ui/messages/es-PE';

const t = messages.requests.detail.timeline;

type TitleSource = Pick<TimelineItemView, 'kind' | 'stepName'> &
  Partial<Pick<TimelineItemView, 'lineNos' | 'changeType'>>;
type PendingSource = Pick<
  TimelineItemView,
  'stepName' | 'assigneeCount' | 'assigneeNames' | 'rule' | 'at'
>;

/**
 * El título del ítem. Los pasos llevan el nombre que escribió el administrador: «Aprobado por
 * Almacén» cuando lo cerraron, «Aprobación parcial · Almacén» si falta alguien (regla `all`) y
 * «Gerencia local» mientras esperan. Sin nombre (línea derivada de las fechas), el título genérico.
 */
export function stepTitle(item: TitleSource): string {
  if (item.stepName) {
    if (item.kind === 'step_approved') return t.approvedBy(item.stepName);
    if (item.kind === 'step_signed') return t.signedBy(item.stepName);
    if (item.kind === 'reminder_sent') return t.reminderSent(item.stepName);
    if (item.kind === 'approval') return item.stepName;
  }
  const lineNos = item.lineNos ?? [];
  if (item.kind === 'line_corrected' && lineNos[0] !== undefined) {
    if (item.changeType === 'add') return t.lineAdded(lineNos[0]);
    if (item.changeType === 'remove') return t.lineRemoved(lineNos[0]);
    return t.lineCorrected(lineNos[0]);
  }
  if (item.kind === 'reconfirmation_requested' && lineNos.length > 0) {
    return t.reconfirmationRequested(
      lineNos.length,
      new Intl.ListFormat('es-PE', { style: 'long', type: 'conjunction' }).format(
        lineNos.map(String),
      ),
    );
  }
  return t.steps[item.kind];
}

/**
 * «Ruby o Sergio» cuando basta uno (`any`) y «Ruby y Sergio» cuando firman todos (`all`); sin regla
 * se usa la disyunción. Lista vacía: cadena vacía.
 */
export function assigneeList(names: readonly string[], rule: 'any' | 'all' | null): string {
  if (names.length === 0) return '';
  return new Intl.ListFormat('es-PE', {
    style: 'long',
    type: rule === 'all' ? 'conjunction' : 'disjunction',
  }).format(names);
}

/** Lo que dice un paso pendiente: un mensaje fijo, o los asignados y desde cuándo esperan. */
export type PendingHint =
  | { readonly kind: 'message'; readonly text: string }
  | { readonly kind: 'assignees'; readonly who: string; readonly since: string | null };

/**
 * «Sin aprobadores asignados» solo cuando el paso de verdad no tiene asignados. Con asignados sin
 * nombre visible, `who` queda vacío y solo se muestra desde cuándo esperan.
 */
export function pendingHint(item: PendingSource): PendingHint {
  const hints = t.hints;
  // Sin nombre de paso, la línea viene de las fechas del documento (sin motor).
  if (item.stepName === null) return { kind: 'message', text: hints.approvalPending };
  if (item.assigneeCount === 0) return { kind: 'message', text: hints.noApprovers };
  return {
    kind: 'assignees',
    who: assigneeList(item.assigneeNames, item.rule),
    since: item.at,
  };
}

/** La advertencia bajo la entrega (E6-H3): null si no quedó ningún producto negativo. */
export function deliveryWarning(
  item: Pick<TimelineItemView, 'kind'> & Partial<Pick<TimelineItemView, 'negativeCount'>>,
): string | null {
  const count = item.negativeCount ?? 0;
  return item.kind === 'delivery' && count > 0 ? t.deliveryNegatives(count) : null;
}

/**
 * El texto bajo el hito y su etiqueta para lectores de pantalla. La corrección muestra su motivo; la
 * reconfirmación pedida repite el mismo motivo y por eso no lo vuelve a mostrar.
 */
export function itemComment(
  item: Pick<TimelineItemView, 'kind' | 'comment'>,
): { readonly label: string; readonly text: string } | null {
  if (!item.comment || item.kind === 'reconfirmation_requested') return null;
  return {
    label: item.kind === 'line_corrected' ? t.reasonLabel : t.commentLabel,
    text: item.comment,
  };
}
