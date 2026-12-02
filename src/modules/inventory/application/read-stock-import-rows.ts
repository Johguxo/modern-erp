// Leer el archivo del stock inicial (E6-H2, inventory.manage): lo hace la capa web ANTES de abrir la
// transacción (leer y descomprimir es trabajo de CPU y memoria que no debe retener una conexión).
// El ctx llega porque el permiso se vuelve a revisar aquí; el archivo no toca la base de datos.
import { extractRowsWith, type ImportRow } from '@/modules/catalog';
import { requirePermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';
import type { SpreadsheetReader } from '@/shared/ports/spreadsheet';

import { STOCK_COLUMNS } from '../domain/initial-stock';

export interface StockImportFileInput {
  /** Nombre original: su extensión decide si es .xlsx o .csv. */
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** Lee la primera hoja y devuelve las filas de datos (ValidationError con `reason` si no sirve). */
export async function readStockImportRows(
  ctx: Ctx,
  input: StockImportFileInput,
  deps: { readonly reader: SpreadsheetReader },
): Promise<ImportRow[]> {
  requirePermission(ctx, 'inventory.manage');
  const sheet = await deps.reader.readFirstSheet({ name: input.name, bytes: input.bytes });
  return extractRowsWith(sheet, STOCK_COLUMNS);
}
