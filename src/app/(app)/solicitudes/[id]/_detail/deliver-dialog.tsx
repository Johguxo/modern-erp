'use client';

// Diálogo «Registrar entrega» del detalle del SOF (E6-H3): confirma la salida de stock y, antes,
// advierte qué productos quedarían con saldo negativo (vista previa informativa: la advertencia
// real queda en la línea de tiempo). Al registrar, la página se recarga con ?entregado=1. Si el
// documento cambió (conflicto o cambio de estado), ofrece «Recargar» en vez de reintentar a ciegas.
import { useRouter } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';

import { Button } from '@/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/ui/components/dialog';
import { FormError } from '@/ui/forms/form-error';
import { messages } from '@/ui/messages/es-PE';

import { deliverRequestAction } from '../../actions';

import {
  balanceText,
  negativeItems,
  shouldReload,
  type DeliveryPreviewView,
} from './deliver-preview';

const t = messages.requests.detail;

export function DeliverDialog({
  requestId,
  version,
  number,
  preview,
  large = false,
  className,
}: {
  requestId: string;
  /** Versión del documento que vio la página: la entrega falla si cambió. */
  version: number;
  number: string | null;
  /** Null si no se pudo calcular: el diálogo se abre sin lista de productos. */
  preview: DeliveryPreviewView | null;
  large?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; reload: boolean } | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const negatives = negativeItems(preview);

  async function deliver() {
    setBusy(true);
    setError(null);
    let navigating = false;
    try {
      const result = await deliverRequestAction({ id: requestId, version });
      if (!result.ok) {
        setError({ message: result.error.message, reload: shouldReload(result.error) });
        return;
      }
      navigating = true;
      setOpen(false);
      router.replace(`/solicitudes/${requestId}?entregado=1`);
      router.refresh();
    } catch {
      setError({ message: messages.errors.codes.INTERNAL, reload: false });
    } finally {
      // Al navegar se deja el botón ocupado para que no se pueda entregar dos veces.
      if (!navigating) setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setError(null);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button size={large ? 'lg' : 'default'} className={className}>
          {t.actions.deliver}
        </Button>
      </DialogTrigger>
      <DialogContent
        onOpenAutoFocus={(event) => {
          // El foco inicial va a «Volver»: «Registrar entrega» es irreversible.
          event.preventDefault();
          backRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.deliver.title(number)}</DialogTitle>
          <DialogDescription>{t.deliver.description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <FormError message={error?.message} />
          {negatives.length > 0 ? (
            <div
              role="status"
              className="rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-[13px] text-warning-text"
            >
              <p className="flex items-center gap-2 font-semibold">
                <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
                {t.deliver.warningTitle(negatives.length)}
              </p>
              <ul
                role="list"
                className="m-0 mt-2 flex max-h-56 list-none flex-col gap-1.5 overflow-y-auto p-0"
              >
                {negatives.map((item) => (
                  <li
                    key={item.productId}
                    className="flex flex-wrap items-baseline justify-between gap-x-3"
                  >
                    <span className="min-w-0 break-words">
                      <span className="font-mono font-semibold">{item.productCode}</span>{' '}
                      {item.description}
                    </span>
                    <span className="font-semibold whitespace-nowrap tabular-nums">
                      {balanceText(item)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2">{t.deliver.warningHint}</p>
            </div>
          ) : null}
          {/* Orden en el DOM = orden de tabulación y de lectura: Registrar, Volver, Recargar. En el
              celular se apilan en ese orden; desde sm se invierte la fila para dejar «Registrar
              entrega» a la derecha. */}
          <DialogFooter className="flex-col sm:flex-row-reverse sm:justify-start">
            <Button type="button" disabled={busy} onClick={() => void deliver()}>
              {busy ? t.deliver.submitting : t.deliver.submit}
            </Button>
            <Button ref={backRef} type="button" variant="outline" onClick={() => setOpen(false)}>
              {t.deliver.back}
            </Button>
            {error?.reload ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  router.refresh();
                }}
              >
                {t.deliver.reload}
              </Button>
            ) : null}
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
