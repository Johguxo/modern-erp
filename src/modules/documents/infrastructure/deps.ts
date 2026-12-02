// Fábricas de dependencias de documents (ADR-005): la composición las arma con la transacción de
// withTenant y las piezas que documents no puede importar (el SOF de requests, la marca de identity,
// la plantilla de src/ui/pdf).
import type { DbExecutor } from '@/db';

import type {
  BrandReader,
  GenerateSofPdfDeps,
  PdfRenderer,
  SofSourceReader,
} from '../application/ports';
import type { Clock } from '@/shared/ports/clock';
import type { FileStorage } from '@/shared/ports/file-storage';
import type { Logger } from '@/shared/ports/logger';

import { createDrizzleFileRepository } from './drizzle-file-repository';

/** Lo que la entrega (web o worker) aporta a documents además de la transacción. */
export interface DocumentsExtras {
  readonly source: SofSourceReader;
  readonly brand: BrandReader;
  readonly renderer: PdfRenderer;
  /** Bucket privado `documents`. */
  readonly storage: FileStorage;
  readonly clock: Clock;
  readonly logger: Logger;
}

function createPdfDeps(tx: DbExecutor, extras: DocumentsExtras): GenerateSofPdfDeps {
  return { files: createDrizzleFileRepository(tx), ...extras };
}

/** Generar y guardar el PDF (worker). */
export const createGenerateSofPdfDeps = createPdfDeps;

/** Descargar el PDF (web). */
export const createGetSofPdfDeps = createPdfDeps;
