// Selección del almacenamiento de archivos por bucket lógico (ADR-013). Ningún módulo se entera de
// qué proveedor hay detrás: reciben el puerto `PublicFileStorage`.
import { createSupabaseFileStorage } from '@/shared/adapters/supabase-file-storage';
import type { StorageLimits } from '@/shared/adapters/storage-limits';
import type { PublicFileStorage } from '@/shared/ports/file-storage';

/** Buckets lógicos de la app, con sus límites (los valida el adaptador antes de subir). */
export const STORAGE_BUCKETS = {
  /** PDF de los SOF: privado, con ruta fija por versión (la caché es corta para no servir uno revocado). */
  documents: {
    supabaseBucket: 'documents',
    cacheControlSeconds: 60,
    limits: { maxBytes: 10 * 1024 * 1024, contentTypes: ['application/pdf'] },
  },
  /** Logos de los clientes: público e inmutable (un año). */
  'brand-assets': {
    supabaseBucket: 'brand-assets',
    cacheControlSeconds: 31536000,
    limits: {
      maxBytes: 512 * 1024,
      contentTypes: ['image/png', 'image/jpeg', 'image/webp'],
    },
  },
} as const satisfies Record<
  string,
  { supabaseBucket: string; cacheControlSeconds: number; limits: StorageLimits }
>;

export type StorageBucketName = keyof typeof STORAGE_BUCKETS;

export function createFileStorage(bucket: StorageBucketName): PublicFileStorage {
  const config = STORAGE_BUCKETS[bucket];
  return createSupabaseFileStorage({
    bucket: config.supabaseBucket,
    cacheControlSeconds: config.cacheControlSeconds,
    limits: config.limits,
  });
}
