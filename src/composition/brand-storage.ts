// Storage público de los logos (E1-H5) para los procesos que no son la web: el PDF (E5-H1) lee de
// ahí los bytes del logo y los correos (E5-H2) arman su URL pública. Perezoso: `next build` y las
// pruebas compilan sin .env.local.
import { createSupabaseFileStorage } from '@/shared/adapters/supabase-file-storage';
import type { PublicFileStorage } from '@/shared/ports/file-storage';

/** Bucket público de los logos (supabase/config.toml; en producción se crea desde el Dashboard). */
const BRAND_BUCKET = 'brand-assets';

let brandStorage: PublicFileStorage | undefined;

export function getBrandStorage(): PublicFileStorage {
  brandStorage ??= createSupabaseFileStorage({
    bucket: BRAND_BUCKET,
    cacheControlSeconds: 31536000,
  });
  return brandStorage;
}
