// Archivos registrados en `files` (E5-H1, modelo-datos §documents) y sus reglas puras: dónde se
// guardan, cuándo siguen vigentes y cómo se llaman al descargarse.

export const FILE_KINDS = ['pdf', 'attachment', 'import'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export interface StoredFile {
  readonly id: string;
  readonly tenantId: string;
  readonly entityType: 'request';
  readonly entityId: string;
  readonly kind: FileKind;
  /** Clave dentro del tenant (el adaptador de Storage antepone `{tenantId}/`). */
  readonly storagePath: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** Versión del documento de la que sale el archivo; null en los adjuntos. */
  readonly sourceVersion: number | null;
  readonly createdAt: Date;
}

export const PDF_MIME = 'application/pdf';

/** Clave del PDF de un SOF en una versión: una versión nueva del documento es un archivo nuevo. */
export function pdfKey(requestId: string, version: number): string {
  return `request/${requestId}/sof-v${version}.pdf`;
}

/** El archivo sigue vigente si salió de la versión actual del documento. */
export function isFresh(file: Pick<StoredFile, 'sourceVersion'>, currentVersion: number): boolean {
  return file.sourceVersion === currentVersion;
}

/** El más reciente de los PDF vigentes, o null. */
export function currentPdf(
  files: readonly StoredFile[],
  currentVersion: number,
): StoredFile | null {
  const fresh = files.filter((file) => file.kind === 'pdf' && isFresh(file, currentVersion));
  return [...fresh].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
}

/** Nombre de descarga: «SOF-0143.pdf»; los borradores no tienen número. */
export function pdfDownloadName(number: string | null): string {
  const base = (number ?? 'SOF-borrador').replace(/[^A-Za-z0-9._-]+/g, '-');
  return `${base}.pdf`;
}
