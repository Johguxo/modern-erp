'use server';

// Acciones de la importación del stock inicial (E6-H2): el archivo llega en FormData (campo
// `file`). Exigen inventory.manage y son de escritura (no pasan en solo lectura).
//
// Igual que la del catálogo: el archivo se lee ANTES de abrir la transacción, pero solo después de
// comprobar sesión, permiso y que la empresa no esté en solo lectura (`prepare`). Las acciones
// internas (no exportadas, no invocables desde el cliente) reciben las filas ya extraídas.
import {
  createStockImportCreateDeps,
  createStockImportJob,
  createStockImportReadDeps,
  previewStockImport,
  readStockImportRows,
} from '@/modules/inventory';
import {
  confirmStockImportContract,
  previewStockImportContract,
} from '@/modules/inventory/contracts';
import type { Ctx } from '@/shared/context';
import { ValidationError } from '@/shared/errors';

import { action, prepare } from '../../../_lib/action';
import { importExtras } from '../../../_lib/catalog';
import { getSpreadsheetReader, readUpload } from '../../../_lib/spreadsheet';

const preview = action(
  previewStockImportContract,
  'inventory.manage',
  ({ ctx, input, tx, shared }) =>
    previewStockImport(ctx, input, createStockImportReadDeps(tx, { client: shared.client })),
  { name: 'inventory.previewStockImport' },
);

const confirm = action(
  confirmStockImportContract,
  'inventory.manage',
  ({ ctx, input, tx, shared }) =>
    createStockImportJob(ctx, input, createStockImportCreateDeps(tx, importExtras(shared))),
  { name: 'inventory.confirmStockImport' },
);

/** Archivo del FormData → filas de datos; revisa el tamaño antes de leer a memoria. */
async function rowsFromForm(ctx: Ctx, formData: FormData) {
  const file = formData.get('file');
  if (!(file instanceof File)) {
    throw new ValidationError({ message: 'Import form needs a file' });
  }
  const upload = await readUpload(file);
  return { rows: await readStockImportRows(ctx, upload, { reader: getSpreadsheetReader() }) };
}

export async function previewStockImportAction(formData: FormData) {
  const read = await prepare('inventory.manage', 'inventory.previewStockImport.read', (ctx) =>
    rowsFromForm(ctx, formData),
  );
  return read.ok ? preview(read.data) : read;
}

export async function confirmStockImportAction(formData: FormData) {
  const read = await prepare('inventory.manage', 'inventory.confirmStockImport.read', (ctx) =>
    rowsFromForm(ctx, formData),
  );
  return read.ok ? confirm(read.data) : read;
}
