// Ruta de los archivos en el almacenamiento, compartida por los adaptadores de FileStorage
// (Supabase y GCS, ADR-013): siempre `${tenantId}/${key}`.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^[a-z0-9][a-z0-9/._-]*$/;

/** `${tenantId}/${key}`, o lanza si el tenant no es un uuid o la clave intenta salirse de su carpeta. */
export function objectPath(tenantId: string, key: string): string {
  if (!UUID.test(tenantId)) throw new Error('Invalid tenant id for storage');
  if (
    !KEY.test(key) ||
    key.includes('..') ||
    key.includes('/.') ||
    key.includes('//') ||
    key.endsWith('/')
  ) {
    throw new Error('Invalid storage key');
  }
  return `${tenantId}/${key}`;
}
