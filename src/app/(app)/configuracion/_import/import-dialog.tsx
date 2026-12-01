'use client';

// «Importar desde Excel» (E2-H3, genérico desde E6-H2): plantilla y archivo → vista previa con
// errores → confirmar. El navegador solo avisa del tamaño; el servidor valida el tipo y el
// contenido, y al confirmar vuelve a leer el archivo (no usa las filas de la vista previa). Cada
// pantalla aporta sus acciones, columnas y textos propios; aquí vive solo el flujo.
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition } from 'react';

import { SPREADSHEET_LIMITS } from '@/shared/ports/spreadsheet';
import type { ActionResult } from '@/shared/result';
import { Button, buttonVariants } from '@/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/ui/components/dialog';
import { Label } from '@/ui/components/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/ui/components/table';
import { FormError } from '@/ui/forms/form-error';
import { cn } from '@/ui/lib/utils';
import { messages } from '@/ui/messages/es-PE';

/** Textos del flujo; cada pantalla aporta los suyos (título, plantilla y campos van aparte). */
export interface ImportDialogTexts {
  description: string;
  downloadTemplate: string;
  fileLabel: string;
  fileHint: string;
  review: string;
  reviewing: string;
  chooseAnother: string;
  confirm: string;
  confirming: string;
  cancel: string;
  chooseFile: string;
  previewTitle: string;
  previewTotals: (total: number, valid: number, failed: number) => string;
  previewShowing: (shown: number, total: number) => string;
  previewTableLabel: string;
  rowColumn: string;
  errorsTitle: string;
  errorsHint: string;
  errorsMore: (count: number) => string;
  noValidRows: string;
  queueFailed: string;
}

/** Un error de la vista previa (misma forma que los de las importaciones del servidor). */
export interface ImportRowError {
  row: number;
  code: string | null;
  field: string | null;
  reason: string;
  params: Record<string, string | number>;
}

/** Columna de la vista previa: clave del valor de la fila y su encabezado. */
export interface ImportColumn {
  key: string;
  label: string;
}

export interface ImportDialogProps {
  readOnly: boolean;
  /** Textos del diálogo, de la pantalla que lo usa. */
  texts: ImportDialogTexts;
  /** Texto de una celda sin valor. */
  noValue: string;
  /** Texto del botón que abre el diálogo. */
  triggerLabel: string;
  title: string;
  /** Aviso bajo el selector de archivo (qué pasa con lo que ya existe). */
  existingHint: string;
  /** Ruta de la plantilla (.xlsx). */
  templateHref: string;
  /** Columnas de la vista previa, en el orden de la plantilla. */
  columns: readonly ImportColumn[];
  /** Acciones de servidor: reciben el FormData con `file` (y lo que su pantalla necesite). */
  previewAction: (formData: FormData) => Promise<ActionResult<Preview>>;
  confirmAction: (formData: FormData) => Promise<ActionResult<{ jobId: string; queued: boolean }>>;
  /** Campos extra del FormData (p. ej. el tipo de importación). */
  formFields?: Readonly<Record<string, string>>;
  /** Pantalla de resultado del trabajo creado. */
  resultHref: (jobId: string) => string;
  /** «Código: es obligatorio.» */
  errorSentence: (error: ImportRowError) => string;
}

/** Errores que se listan debajo de la tabla; el resto se resume en «y N más». */
const LISTED_ERRORS = 50;

export interface Preview {
  total: number;
  valid: number;
  failed: number;
  errorsTotal: number;
  rows: { row: number; values: Record<string, string | null> }[];
  errors: ImportRowError[];
}

export function ImportDialog({
  readOnly,
  texts: t,
  noValue,
  triggerLabel,
  title,
  existingHint,
  templateHref,
  columns,
  previewAction,
  confirmAction,
  formFields = {},
  resultHref,
  errorSentence,
}: ImportDialogProps) {
  const router = useRouter();
  const fileId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const reset = () => {
    setFile(null);
    setPreview(null);
    setError(undefined);
    if (inputRef.current) inputRef.current.value = '';
  };

  const formData = (selected: File) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(formFields)) data.set(key, value);
    data.set('file', selected);
    return data;
  };

  const onFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setPreview(null);
    setError(undefined);
    const selected = event.target.files?.[0] ?? null;
    if (selected && selected.size > SPREADSHEET_LIMITS.maxFileBytes) {
      setFile(null);
      setError(messages.errors.reasons.file_too_large());
      return;
    }
    setFile(selected);
  };

  const review = () => {
    if (!file) {
      setError(t.chooseFile);
      return;
    }
    setError(undefined);
    startTransition(async () => {
      try {
        const result = await previewAction(formData(file));
        if (!result.ok) {
          setPreview(null);
          setError(result.error.message);
          return;
        }
        setPreview(result.data);
      } catch {
        // La promesa de la server action se rechazó (red, despliegue nuevo): mensaje genérico.
        setPreview(null);
        setError(messages.errors.codes.INTERNAL);
      }
    });
  };

  const confirm = () => {
    if (!file) return;
    setError(undefined);
    startTransition(async () => {
      try {
        const result = await confirmAction(formData(file));
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        if (!result.data.queued) {
          setError(t.queueFailed);
          return;
        }
        router.push(resultHref(result.data.jobId) as Route);
      } catch {
        setError(messages.errors.codes.INTERNAL);
      }
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (!next) reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={readOnly}>
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>

        <FormError message={error} />

        <div className="flex flex-col gap-3">
          <div>
            <a href={templateHref} download className={cn(buttonVariants({ variant: 'outline' }))}>
              {t.downloadTemplate}
            </a>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={fileId}>{t.fileLabel}</Label>
            <input
              id={fileId}
              ref={inputRef}
              type="file"
              accept=".xlsx,.csv"
              disabled={pending}
              onChange={onFileChange}
              aria-describedby={`${fileId}-hint`}
              className="block min-h-11 w-full text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:font-medium"
            />
            <p id={`${fileId}-hint`} className="text-sm text-muted-foreground">
              {t.fileHint} {existingHint}
            </p>
          </div>
        </div>

        <div aria-live="polite">
          {preview ? (
            <PreviewSection
              columns={columns}
              preview={preview}
              errorSentence={errorSentence}
              texts={t}
              noValue={noValue}
            />
          ) : null}
        </div>

        <DialogFooter className="gap-2">
          {preview ? (
            <>
              <Button type="button" variant="outline" disabled={pending} onClick={reset}>
                {t.chooseAnother}
              </Button>
              <Button type="button" disabled={pending || preview.valid === 0} onClick={confirm}>
                {pending ? t.confirming : t.confirm}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                {t.cancel}
              </Button>
              <Button type="button" disabled={pending || !file} onClick={review}>
                {pending ? t.reviewing : t.review}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PreviewSection({
  columns,
  preview,
  errorSentence,
  texts: t,
  noValue,
}: {
  columns: readonly ImportColumn[];
  preview: Preview;
  errorSentence: (error: ImportRowError) => string;
  texts: ImportDialogTexts;
  noValue: string;
}) {
  const errorId = (row: number, field: string) => `import-error-${row}-${field}`;
  // Por fila y columna: el primer error de esa celda.
  const byCell = new Map<string, ImportRowError>();
  for (const error of preview.errors) {
    const key = `${error.row}:${error.field ?? ''}`;
    if (!byCell.has(key)) byCell.set(key, error);
  }
  const listed = preview.errors.slice(0, LISTED_ERRORS);

  return (
    <section aria-labelledby="import-preview-title" className="flex flex-col gap-3">
      <h3 id="import-preview-title" className="text-base font-semibold">
        {t.previewTitle}
      </h3>
      <p>{t.previewTotals(preview.total, preview.valid, preview.failed)}</p>
      {preview.valid === 0 ? <FormError message={t.noValidRows} /> : null}
      <Table aria-label={t.previewTableLabel}>
        <TableHeader>
          <TableRow>
            <TableHead>{t.rowColumn}</TableHead>
            {columns.map((column) => (
              <TableHead key={column.key}>{column.label}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {preview.rows.map((row) => (
            <TableRow key={row.row}>
              <TableCell className="text-muted-foreground">{row.row}</TableCell>
              {columns.map(({ key }) => {
                const cellError = byCell.get(`${row.row}:${key}`);
                return (
                  <TableCell
                    key={key}
                    aria-describedby={cellError ? errorId(row.row, key) : undefined}
                    className={cn(cellError && 'bg-warning-bg text-warning-text')}
                  >
                    {row.values[key] ?? noValue}
                    {cellError ? (
                      <span id={errorId(row.row, key)} className="block text-xs">
                        {errorSentence(cellError)}
                      </span>
                    ) : null}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-sm text-muted-foreground">
        {t.previewShowing(preview.rows.length, preview.total)}
      </p>

      {listed.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h4 className="font-medium">{t.errorsTitle}</h4>
          <p className="text-sm text-muted-foreground">{t.errorsHint}</p>
          <ul className="list-disc pl-5 text-sm">
            {listed.map((error, index) => (
              <li key={`${error.row}-${error.field ?? ''}-${index}`}>
                {t.rowColumn} {error.row}
                {error.code ? ` (${error.code})` : ''}: {errorSentence(error)}
              </li>
            ))}
          </ul>
          {preview.errorsTotal > listed.length ? (
            <p className="text-sm text-muted-foreground">
              {t.errorsMore(preview.errorsTotal - listed.length)}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
