'use client';

// «Importar desde Excel» del catálogo (E2-H3): envoltorio del diálogo genérico (`_import`) con las
// acciones, columnas y textos de productos y equipos.
import type { ImportKind } from '@/modules/catalog/contracts';
import { messages } from '@/ui/messages/es-PE';

import { ImportDialog as GenericImportDialog, type ImportColumn } from '../_import/import-dialog';

import { confirmImportAction, previewImportAction } from './import-actions';
import { errorSentence } from './import-row-errors';

const t = messages.catalog.importer;

const TEMPLATE_HREF = {
  products: '/configuracion/productos/plantilla',
  equipment: '/configuracion/equipos/plantilla',
} as const;

/** Columnas de la vista previa (clave de la fila importada), en el orden de la plantilla. */
const COLUMN_KEYS: Record<
  ImportKind,
  readonly ('code' | 'name' | 'unit' | 'category' | 'price' | 'currency' | 'type')[]
> = {
  products: ['code', 'name', 'unit', 'category', 'price', 'currency'],
  equipment: ['code', 'name', 'type'],
};

const columnsOf = (kind: ImportKind): ImportColumn[] =>
  COLUMN_KEYS[kind].map((key) => ({ key, label: t.fields[key] }));

export function ImportDialog({ kind, readOnly }: { kind: ImportKind; readOnly: boolean }) {
  return (
    <GenericImportDialog
      readOnly={readOnly}
      texts={t}
      noValue={messages.catalog.noValue}
      triggerLabel={messages.catalog.import}
      title={t.title[kind]}
      existingHint={t.existingHint}
      templateHref={TEMPLATE_HREF[kind]}
      columns={columnsOf(kind)}
      previewAction={previewImportAction}
      confirmAction={confirmImportAction}
      formFields={{ kind }}
      resultHref={(jobId) => `/configuracion/importaciones/${jobId}`}
      errorSentence={errorSentence}
    />
  );
}
