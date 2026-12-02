// Esquemas comunes de la importación del stock inicial (E6-H2): filas del archivo, error por fila y
// resumen. Solo Zod: aptos para el cliente.
import { z } from 'zod';

import { STOCK_IMPORT_LIMITS } from '../domain/initial-stock';

export const IMPORT_STATUSES = ['pending', 'processing', 'completed', 'failed'] as const;
export const importStatusSchema = z.enum(IMPORT_STATUSES);

/** Fila sin validar tal como llega del archivo (y como se guarda en import_jobs.payload). */
export const importRowSchema = z.object({
  row: z.number().int().min(2),
  values: z.record(z.string(), z.string().nullable()),
});

/** Filas que entran a la vista previa y a la creación del trabajo: acotadas por si algo las arma mal. */
export const importRowsInputSchema = z
  .array(
    z.object({
      row: z.number().int().min(2).max(1_048_576),
      values: z
        .record(z.string().max(30), z.string().max(1001).nullable())
        .refine((values) => Object.keys(values).length <= 10),
    }),
  )
  .max(STOCK_IMPORT_LIMITS.maxRows);

/** Lo que se guarda en import_jobs.payload hasta que el worker lo procesa. */
export const stockImportPayloadSchema = z.object({ rows: z.array(importRowSchema) });

export const rowErrorSchema = z.object({
  /** Número de fila de la hoja (el encabezado es la 1). */
  row: z.number().int().min(1),
  /** Código del producto de esa fila, si se pudo leer. */
  code: z.string().nullable(),
  /** Columna con el problema (`code` o `quantity`), o null si es de toda la fila. */
  field: z.string().nullable(),
  /** Clave del mensaje (messages.stock.importer.rowReasons). */
  reason: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])),
});

export const stockImportSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  recorded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});

export type RowError = z.infer<typeof rowErrorSchema>;
export type StockImportSummary = z.infer<typeof stockImportSummarySchema>;
