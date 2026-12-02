// Selección del almacenamiento de archivos por bucket lógico (ADR-013). Ningún módulo se entera de
// qué proveedor hay detrás: reciben el puerto `PublicFileStorage`.
import { getEnv, type Env } from '@/env';
import { createGcsFileStorage } from '@/shared/adapters/gcs-file-storage';
import { createSupabaseFileStorage } from '@/shared/adapters/supabase-file-storage';
import type { StorageLimits } from '@/shared/adapters/storage-limits';
import type { PublicFileStorage } from '@/shared/ports/file-storage';

/** Buckets lógicos de la app, con sus límites (los valida el adaptador antes de subir). */
export const STORAGE_BUCKETS = {
  /** PDF de los SOF: privado, con ruta fija por versión (la caché es corta para no servir uno revocado). */
  documents: {
    supabaseBucket: 'documents',
    gcsBucketKey: 'GCS_BUCKET_DOCUMENTS',
    cacheControlSeconds: 60,
    privateCache: true,
    limits: { maxBytes: 10 * 1024 * 1024, contentTypes: ['application/pdf'] },
  },
  /** Logos de los clientes: público e inmutable (un año). */
  'brand-assets': {
    supabaseBucket: 'brand-assets',
    gcsBucketKey: 'GCS_BUCKET_BRAND_ASSETS',
    cacheControlSeconds: 31536000,
    limits: {
      maxBytes: 512 * 1024,
      contentTypes: ['image/png', 'image/jpeg', 'image/webp'],
    },
  },
} as const satisfies Record<
  string,
  {
    supabaseBucket: string;
    gcsBucketKey: 'GCS_BUCKET_DOCUMENTS' | 'GCS_BUCKET_BRAND_ASSETS';
    cacheControlSeconds: number;
    privateCache?: boolean;
    limits: StorageLimits;
  }
>;

export type StorageBucketName = keyof typeof STORAGE_BUCKETS;

/**
 * Con `FILE_STORAGE_PROVIDER=gcs` (producción) usa los buckets de GCS; si no, los de Supabase
 * Storage (local y CI). El cliente real se crea al primer uso: `next build` y las pruebas compilan
 * sin credenciales.
 */
export function createFileStorage(
  bucket: StorageBucketName,
  env: Pick<
    Env,
    | 'FILE_STORAGE_PROVIDER'
    | 'GCP_SERVICE_ACCOUNT_KEY_B64'
    | 'GCS_BUCKET_DOCUMENTS'
    | 'GCS_BUCKET_BRAND_ASSETS'
  > = getEnv(),
): PublicFileStorage {
  const config = STORAGE_BUCKETS[bucket];
  if (env.FILE_STORAGE_PROVIDER === 'gcs') {
    const gcsBucket = env[config.gcsBucketKey];
    if (!gcsBucket) throw new Error(`Missing ${config.gcsBucketKey}`);
    return createGcsFileStorage({
      bucket: gcsBucket,
      cacheControlSeconds: config.cacheControlSeconds,
      ...('privateCache' in config ? { privateCache: config.privateCache } : {}),
      limits: config.limits,
      ...(env.GCP_SERVICE_ACCOUNT_KEY_B64
        ? { serviceAccountKeyB64: env.GCP_SERVICE_ACCOUNT_KEY_B64 }
        : {}),
    });
  }
  return createSupabaseFileStorage({
    bucket: config.supabaseBucket,
    cacheControlSeconds: config.cacheControlSeconds,
    limits: config.limits,
  });
}
