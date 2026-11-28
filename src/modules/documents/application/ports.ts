// Puertos de documents (E5-H1). El módulo no importa la plantilla: la composición
// (src/composition/documents.ts) conecta cada puerto con su implementación.
import type { Ctx } from '@/shared/context';
import type { Clock } from '@/shared/ports/clock';
import type { FileStorage } from '@/shared/ports/file-storage';
import type { Logger } from '@/shared/ports/logger';

import type { FileKind, StoredFile } from '../domain/file';
import type { SofPdfModel, SofSource } from '../domain/sof-pdf';

export interface NewFile {
  readonly entityType: 'request';
  readonly entityId: string;
  readonly kind: FileKind;
  readonly storagePath: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sourceVersion: number | null;
  readonly createdBy: string | null;
}

export interface FileRepository {
  /** Los archivos de una entidad, del más reciente al más antiguo. */
  listByEntity(
    tenantId: string,
    entityType: 'request',
    entityId: string,
  ): Promise<readonly StoredFile[]>;
  /** Null si ya había un archivo con esa ruta (otro worker llegó antes). */
  insert(tenantId: string, file: NewFile): Promise<StoredFile | null>;
}

/** El SOF tal como lo ve `ctx`; lanza NotFoundError si no existe o no lo puede ver. */
export interface SofSourceReader {
  load(ctx: Ctx, requestId: string): Promise<SofSource>;
}

export interface PdfBrand {
  readonly name: string;
  /** `#RRGGBB` o null. */
  readonly primaryColor: string | null;
  /** Solo PNG o JPG: @react-pdf/renderer no admite WebP (el lector devuelve null en ese caso). */
  readonly logo: { readonly bytes: Uint8Array; readonly format: 'png' | 'jpg' } | null;
}

export interface BrandReader {
  load(ctx: Ctx): Promise<PdfBrand>;
}

export interface PdfRenderInput {
  readonly model: SofPdfModel;
  readonly brand: PdfBrand;
  /** Zona del tenant, para las fechas. */
  readonly timezone: string;
  readonly generatedAt: Date;
}

export interface PdfRenderer {
  render(input: PdfRenderInput): Promise<Uint8Array>;
}

/** Lo común a los dos casos de uso. */
interface PdfDeps {
  readonly files: FileRepository;
  readonly source: SofSourceReader;
  readonly brand: BrandReader;
  readonly renderer: PdfRenderer;
  readonly storage: FileStorage;
  readonly clock: Clock;
  readonly logger: Logger;
}

export type GenerateSofPdfDeps = PdfDeps;
export type GetSofPdfDeps = PdfDeps;
