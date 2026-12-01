// Plantilla .xlsx de la importación del catálogo (E2-H3): hoja 1 con los encabezados y hoja 2 con
// las instrucciones (textos de es-PE). Los códigos y demás textos van con formato de texto para no
// perder ceros a la izquierda. La descarga exige sesión (401) y el permiso de la plantilla (404: no revela
// que existe).
import { columnsOf, type ImportKind } from '@/modules/catalog';
import { STOCK_COLUMNS } from '@/modules/inventory';
import { hasPermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';
import type { Permission } from '@/shared/permissions';
import type { SpreadsheetSheet, SpreadsheetWriter } from '@/shared/ports/spreadsheet';
import { messages } from '@/ui/messages/es-PE';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const t = messages.catalog.importer.template;

/** Lo que distingue una plantilla de otra: permiso, nombre del archivo y hojas. */
export interface TemplateSpec {
  readonly permission: Permission;
  /** Nombre del archivo descargado, sin extensión. */
  readonly fileName: string;
  readonly sheets: () => SpreadsheetSheet[];
}

/** Plantilla de un tipo de importación del catálogo (E2-H3). */
export function catalogTemplateSpec(kind: ImportKind): TemplateSpec {
  return {
    permission: 'catalog.manage',
    fileName: t.fileName[kind],
    sheets: () => templateSheets(kind),
  };
}

/** Plantilla del stock inicial (E6-H2): Código y Cantidad, con la advertencia de que no se corrige. */
export function stockTemplateSpec(): TemplateSpec {
  const s = messages.stock.importer.template;
  return {
    permission: 'inventory.manage',
    fileName: s.fileName,
    sheets: () => [
      {
        name: s.sheets.stock,
        rows: [STOCK_COLUMNS.map((spec) => (spec.required ? `${spec.header} *` : spec.header))],
        // El código va como texto para que Excel no convierta 00123 en 123.
        textColumns: [0],
        widths: [18, 16],
      },
      {
        name: s.sheets.instructions,
        rows: [[s.instructionsTitle], [''], ...s.lines.map((line) => [line])],
        widths: [110],
      },
    ],
  };
}

export function templateSheets(kind: ImportKind): SpreadsheetSheet[] {
  const specs = columnsOf(kind);
  return [
    {
      name: t.sheets[kind],
      rows: [specs.map((spec) => (spec.required ? `${spec.header} *` : spec.header))],
      // Todo es texto menos el precio: así Excel no convierte códigos como 00123 en 123.
      textColumns: specs.flatMap((spec, index) => (spec.key === 'price' ? [] : [index])),
      widths: specs.map((spec) => (spec.key === 'name' ? 40 : 18)),
    },
    {
      name: t.sheets.instructions,
      rows: [[t.instructionsTitle], [''], ...[...t.common, ...t[kind]].map((line) => [line])],
      widths: [110],
    },
  ];
}

export interface TemplateRouteDeps {
  readonly resolveCtx: () => Promise<Ctx | null>;
  readonly writer: SpreadsheetWriter;
}

const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } as const;

export function createTemplateRoute(spec: TemplateSpec, deps: TemplateRouteDeps) {
  return async function GET(): Promise<Response> {
    const ctx = await deps.resolveCtx();
    if (!ctx) return new Response(null, { status: 401, headers: BASE_HEADERS });
    if (!hasPermission(ctx, spec.permission)) {
      return new Response(null, { status: 404, headers: BASE_HEADERS });
    }
    const bytes = await deps.writer.writeWorkbook(spec.sheets());
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        ...BASE_HEADERS,
        'Content-Type': XLSX_TYPE,
        'Content-Disposition': `attachment; filename="${spec.fileName}.xlsx"`,
      },
    });
  };
}
