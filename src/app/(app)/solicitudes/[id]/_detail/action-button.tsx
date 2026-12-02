// Botón de una acción del detalle. Solo las acciones conectadas (detail-actions.ts) funcionan; las
// demás se ven deshabilitadas y apuntan a la nota «se habilita pronto» cuando existe.
import type { Route } from 'next';
import Link from 'next/link';

import type { RequestAction, RequestDetailLine, RequestStatus } from '@/modules/requests';
import type { CurrencyCode } from '@/ui/format/money';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/lib/utils';
import { messages } from '@/ui/messages/es-PE';

import type { SelectOption } from '../../_editor/load-editor-data';

import { CancelRequestDialog } from './cancel-request-dialog';
import { CorrectLineDialog } from './correct-line-dialog';
import { DecisionDialog } from './decision-dialog';
import type { DeliveryPreviewView } from './deliver-preview';
import { DeliverDialog } from './deliver-dialog';
import { ResubmitButton } from './resubmit-button';
import { isActionEnabled, isImplemented } from './detail-actions';

const t = messages.requests.detail.actions;

const STYLE: Record<RequestAction, { variant: 'default' | 'outline'; className?: string }> = {
  edit_draft: { variant: 'default' },
  resubmit: { variant: 'default' },
  deliver: { variant: 'default' },
  approve: { variant: 'default', className: 'bg-success text-white hover:bg-success/90' },
  request_changes: { variant: 'outline' },
  reject: { variant: 'outline', className: 'border-danger/40 text-danger hover:text-danger' },
  cancel: { variant: 'outline' },
  correct_line: { variant: 'outline' },
  download_pdf: { variant: 'outline' },
};

export function ActionButton({
  action,
  requestId,
  readOnly,
  large = false,
  noteId,
  className,
  version,
  number = null,
  status,
  stepId = null,
  deliveryPreview = null,
  correction,
}: {
  action: RequestAction;
  requestId: string;
  readOnly: boolean;
  /** El botón principal del panel mide 48 px; los demás, 44 px. */
  large?: boolean;
  /** Id de la nota «se habilita pronto»; solo lo usan las acciones aún sin conectar. */
  noteId?: string;
  className?: string;
  /** Versión y número del documento: «Anular» los necesita. */
  version?: number;
  number?: string | null;
  /** Estado del documento: «Editar» se llama «Editar solicitud» tras pedir cambios. */
  status?: RequestStatus;
  /** El paso pendiente del usuario: las decisiones lo necesitan. */
  stepId?: string | null;
  /** La vista previa de la entrega: «Registrar entrega» la muestra en su diálogo; null si no hay. */
  deliveryPreview?: DeliveryPreviewView | null;
  /** Lo que necesita «Corregir una línea": las líneas, los equipos activos y la moneda. */
  correction?: {
    lines: readonly RequestDetailLine[];
    equipment: readonly SelectOption[];
    currency: CurrencyCode;
  };
}) {
  const style = STYLE[action];
  const size = large ? 'lg' : 'default';
  const classes = cn(style.className, className);

  if (isActionEnabled(action, readOnly) && action === 'download_pdf') {
    // Un enlace normal (no next/link): la ruta responde con un adjunto o redirige a Storage.
    return (
      <Button asChild variant={style.variant} size={size} className={classes}>
        <a href={`/solicitudes/${requestId}/pdf`}>{t[action]}</a>
      </Button>
    );
  }
  if (isActionEnabled(action, readOnly) && action === 'edit_draft') {
    // Tras pedir cambios, lo principal es reenviar: «Editar solicitud» pasa a secundario.
    const variant = status === 'changes_requested' ? 'outline' : style.variant;
    return (
      <Button asChild variant={variant} size={size} className={classes}>
        <Link href={`/solicitudes/${requestId}/editar` as Route}>
          {status === 'changes_requested' ? t.edit_request : t[action]}
        </Link>
      </Button>
    );
  }
  if (isActionEnabled(action, readOnly) && action === 'cancel' && version !== undefined) {
    return (
      <CancelRequestDialog
        requestId={requestId}
        version={version}
        number={number}
        large={large}
        className={classes}
      />
    );
  }
  if (
    isActionEnabled(action, readOnly) &&
    action === 'correct_line' &&
    version !== undefined &&
    correction
  ) {
    return (
      <CorrectLineDialog
        requestId={requestId}
        version={version}
        number={number}
        lines={correction.lines}
        equipment={correction.equipment}
        currency={correction.currency}
        large={large}
        className={classes}
      />
    );
  }
  if (isActionEnabled(action, readOnly) && action === 'deliver' && version !== undefined) {
    return (
      <DeliverDialog
        requestId={requestId}
        version={version}
        number={number}
        preview={deliveryPreview}
        large={large}
        className={classes}
      />
    );
  }
  if (isActionEnabled(action, readOnly) && action === 'resubmit' && version !== undefined) {
    return (
      <ResubmitButton requestId={requestId} version={version} large={large} className={classes} />
    );
  }
  if (
    isActionEnabled(action, readOnly) &&
    (action === 'approve' || action === 'request_changes' || action === 'reject') &&
    version !== undefined &&
    stepId !== null
  ) {
    return (
      <DecisionDialog
        decision={action}
        requestId={requestId}
        version={version}
        stepId={stepId}
        number={number}
        trigger={
          <Button variant={style.variant} size={size} className={classes}>
            {t[action]}
          </Button>
        }
      />
    );
  }
  // aria-disabled (y no disabled): el botón recibe el foco y el lector de pantalla oye la nota. Sin
  // onClick, un clic no hace nada. En solo lectura, «Editar borrador» ya está explicado por el
  // aviso del layout: no se describe como «se habilita pronto».
  return (
    <Button
      type="button"
      variant={style.variant}
      size={size}
      className={cn(classes, 'aria-disabled:pointer-events-none aria-disabled:opacity-50')}
      aria-disabled="true"
      aria-describedby={isImplemented(action) ? undefined : noteId}
    >
      {t[action]}
    </Button>
  );
}
