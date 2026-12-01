'use client';

// «Importar stock inicial» (E6-H2): envoltorio del diálogo genérico (`_import`) con las acciones,
// columnas y textos del stock inicial. Avisa que el stock inicial no se puede corregir después.
import { messages } from '@/ui/messages/es-PE';

import { ImportDialog as GenericImportDialog, type ImportColumn } from '../_import/import-dialog';

import { confirmStockImportAction, previewStockImportAction } from './import-actions';
import { errorSentence } from './import-row-errors';

const t = messages.stock.importer;

const COLUMNS: readonly ImportColumn[] = [
  { key: 'code', label: t.fields.code },
  { key: 'quantity', label: t.fields.quantity },
];

export function StockImportDialog({ readOnly }: { readOnly: boolean }) {
  return (
    <GenericImportDialog
      readOnly={readOnly}
      texts={t}
      noValue={messages.catalog.noValue}
      triggerLabel={messages.stock.import}
      title={t.title}
      existingHint={t.existingHint}
      templateHref="/configuracion/stock/plantilla"
      columns={COLUMNS}
      previewAction={previewStockImportAction}
      confirmAction={confirmStockImportAction}
      resultHref={(jobId) => `/configuracion/stock/importaciones/${jobId}`}
      errorSentence={errorSentence}
    />
  );
}
