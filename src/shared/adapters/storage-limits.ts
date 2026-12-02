// Límites de un bucket lógico (ADR-013): GCS no los tiene, así que la aplicación los valida antes
// de subir, en los dos adaptadores. Es la última barrera; el dominio ya valida antes.
export interface StorageLimits {
  readonly maxBytes: number;
  readonly contentTypes: readonly string[];
}

/** Lanza un error técnico (nunca llega al usuario) si el archivo pasa los límites. */
export function assertWithinLimits(
  limits: StorageLimits,
  input: { body: Uint8Array; contentType: string },
): void {
  if (input.body.byteLength > limits.maxBytes) throw new Error('Storage file too large');
  if (!limits.contentTypes.includes(input.contentType)) {
    throw new Error('Storage content type not allowed');
  }
}
