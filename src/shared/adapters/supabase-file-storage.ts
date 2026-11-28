// Adaptador de FileStorage sobre Supabase Storage (E1-H5, ADR-003). Usa la service role (solo
// servidor), que salta la RLS de Storage: el aislamiento entre tenants lo da la ruta
// `${tenantId}/${key}`, que arma el servidor y que aquí se vuelve a validar.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { getEnv } from '../../env';
import type { PublicFileStorage } from '../ports/file-storage';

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

let cached: SupabaseClient | undefined;

function client(): SupabaseClient {
  if (typeof window !== 'undefined') throw new Error('FileStorage solo se usa en el servidor.');
  const env = getEnv();
  cached ??= createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  return cached;
}

export function createSupabaseFileStorage(options: {
  bucket: string;
  /** Caché del navegador/CDN de cada objeto. Público e inmutable: un año; privado: poco. */
  cacheControlSeconds?: number;
  /** Para pruebas: un cliente falso con `storage`. Por defecto, el de la service role. */
  client?: Pick<SupabaseClient, 'storage'>;
}): PublicFileStorage {
  const bucket = () => (options.client ?? client()).storage.from(options.bucket);
  const upload = async (
    input: { tenantId: string; key: string; body: Uint8Array; contentType: string },
    upsert: boolean,
  ): Promise<void> => {
    const { error } = await bucket().upload(objectPath(input.tenantId, input.key), input.body, {
      contentType: input.contentType,
      cacheControl: String(options.cacheControlSeconds ?? 31536000),
      upsert,
    });
    if (error) throw Object.assign(new Error('Storage upload failed'), { cause: error });
  };
  return {
    put: (input) => upload(input, false),
    upsert: (input) => upload(input, true),
    async get({ tenantId, key }) {
      const { data, error } = await bucket().download(objectPath(tenantId, key));
      if (error) {
        // Supabase responde 400 (o 404) cuando el objeto no existe: solo eso es "ausente".
        const detail = error as { status?: number; statusCode?: string | number; message?: string };
        const notFound =
          detail.status === 404 ||
          detail.statusCode === '404' ||
          detail.statusCode === 404 ||
          (detail.status === 400 && /not.?found|does not exist/i.test(detail.message ?? ''));
        if (notFound) return null;
        throw Object.assign(new Error('Storage download failed'), { cause: error });
      }
      return new Uint8Array(await data.arrayBuffer());
    },
    async getSignedUrl({ tenantId, key, expiresInSeconds, downloadName }) {
      const { data, error } = await bucket().createSignedUrl(
        objectPath(tenantId, key),
        expiresInSeconds,
        downloadName ? { download: downloadName } : undefined,
      );
      if (error) throw Object.assign(new Error('Storage signed URL failed'), { cause: error });
      return data.signedUrl;
    },
    async remove({ tenantId, key }) {
      const { error } = await bucket().remove([objectPath(tenantId, key)]);
      if (error) throw Object.assign(new Error('Storage remove failed'), { cause: error });
    },
    publicUrl({ tenantId, key }) {
      return bucket().getPublicUrl(objectPath(tenantId, key)).data.publicUrl;
    },
  };
}
