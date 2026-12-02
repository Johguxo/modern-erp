// Puerto de archivos. El adaptador guarda en `${tenantId}/${key}` (modelo-datos, tabla files):
// el aislamiento entre tenants lo da la ruta.
export interface FileStorage {
  put(input: {
    tenantId: string;
    key: string;
    body: Uint8Array;
    contentType: string;
  }): Promise<void>;
  /** Como `put`, pero reemplaza el archivo si ya existe (reintentos idempotentes de un job). */
  upsert(input: {
    tenantId: string;
    key: string;
    body: Uint8Array;
    contentType: string;
  }): Promise<void>;
  /** Contenido del archivo, o null si no existe. */
  get(input: { tenantId: string; key: string }): Promise<Uint8Array | null>;
  /**
   * URL firmada de lectura. Con `downloadName`, el navegador la descarga con ese nombre (adjunto)
   * en vez de mostrarla.
   */
  getSignedUrl(input: {
    tenantId: string;
    key: string;
    expiresInSeconds: number;
    downloadName?: string;
  }): Promise<string>;
  remove(input: { tenantId: string; key: string }): Promise<void>;
}

/**
 * Archivos de un bucket público (E1-H5: logos de los clientes). La URL es estable y no expira:
 * úsalo solo para archivos no sensibles con nombre imposible de adivinar (uuid).
 */
export interface PublicFileStorage extends FileStorage {
  publicUrl(input: { tenantId: string; key: string }): string;
}
