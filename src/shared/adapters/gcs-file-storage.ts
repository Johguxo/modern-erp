// Adaptador de FileStorage sobre Google Cloud Storage (ADR-013). Mismo contrato que el de Supabase:
// el aislamiento entre tenants lo da la ruta `${tenantId}/${key}`, que aquí se vuelve a validar.
// Los límites de tamaño y tipo los valida la aplicación (GCS no los tiene por bucket).
import { Storage } from '@google-cloud/storage';

import type { PublicFileStorage } from '../ports/file-storage';
import { assertWithinLimits, type StorageLimits } from './storage-limits';
import { objectPath } from './storage-path';

/** Lo mínimo de `@google-cloud/storage` que usa el adaptador: así las pruebas inyectan un falso. */
export interface GcsFile {
  save(
    data: Uint8Array,
    options: {
      contentType: string;
      resumable: boolean;
      metadata: { cacheControl: string };
      preconditionOpts?: { ifGenerationMatch: number };
    },
  ): Promise<void>;
  download(): Promise<[Uint8Array]>;
  delete(options: { ignoreNotFound: boolean }): Promise<unknown>;
  getSignedUrl(config: {
    version: 'v4';
    action: 'read';
    expires: number;
    responseDisposition?: string;
  }): Promise<[string]>;
}

export interface GcsClient {
  bucket(name: string): { file(path: string): GcsFile };
}

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  project_id?: string;
}

/**
 * Decodifica la clave de la cuenta de servicio (JSON en base64). El error no lleva `cause` ni
 * ningún fragmento de la clave: nunca se registra ni se muestra.
 */
export function decodeServiceAccountKey(keyB64: string): ServiceAccountKey {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(keyB64, 'base64').toString('utf8'));
  } catch {
    throw new Error('Invalid GCP service account key');
  }
  const record =
    typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const { client_email: email, private_key: privateKey, project_id: projectId } = record;
  if (typeof email !== 'string' || typeof privateKey !== 'string') {
    throw new Error('Invalid GCP service account key');
  }
  return {
    client_email: email,
    private_key: privateKey,
    ...(typeof projectId === 'string' ? { project_id: projectId } : {}),
  };
}

/** Cliente real de GCS con la clave de la cuenta de servicio. Solo servidor. */
export function createGcsClient(keyB64: string): GcsClient {
  if (typeof window !== 'undefined') throw new Error('FileStorage solo se usa en el servidor.');
  const credentials = decodeServiceAccountKey(keyB64);
  return new Storage({ credentials, projectId: credentials.project_id });
}

/** `Content-Disposition: attachment` con nombre ASCII y su versión UTF-8 (RFC 6266 / 5987). */
export function attachmentDisposition(name: string): string {
  const wellFormed = name.toWellFormed();
  const ascii = wellFormed.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(wellFormed).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 404;
}

export function createGcsFileStorage(options: {
  bucket: string;
  /** Caché del navegador/CDN de cada objeto. Público e inmutable: un año; privado: poco. */
  cacheControlSeconds?: number;
  /** Cache-Control `private`: para archivos que no deben guardarse en cachés compartidas (PDF). */
  privateCache?: boolean;
  /** Tamaño y tipos permitidos: se validan antes de subir (ADR-013). */
  limits: StorageLimits;
  /** JSON de la cuenta de servicio en base64. Se decodifica al primer uso, no al crear el adaptador. */
  serviceAccountKeyB64?: string;
  /** Para pruebas: un cliente falso. Por defecto, el real con `serviceAccountKeyB64`. */
  storage?: GcsClient;
}): PublicFileStorage {
  let client: GcsClient | undefined = options.storage;
  const file = (tenantId: string, key: string): GcsFile => {
    const path = objectPath(tenantId, key);
    if (!client) {
      if (!options.serviceAccountKeyB64) throw new Error('Missing GCP service account key');
      client = createGcsClient(options.serviceAccountKeyB64);
    }
    return client.bucket(options.bucket).file(path);
  };
  const upload = async (
    input: { tenantId: string; key: string; body: Uint8Array; contentType: string },
    overwrite: boolean,
  ): Promise<void> => {
    assertWithinLimits(options.limits, input);
    const target = file(input.tenantId, input.key);
    try {
      await target.save(input.body, {
        contentType: input.contentType,
        resumable: false,
        metadata: {
          cacheControl: `${options.privateCache ? 'private, ' : ''}max-age=${options.cacheControlSeconds ?? 31536000}`,
        },
        // `put` falla si el objeto ya existe. Con `ifGenerationMatch: 0` el SDK reintenta y, si la
        // primera respuesta se perdió, el reintento da 412 y se informa "Storage upload failed"
        // aunque el objeto exista (aceptado: solo lo usan los logos, con clave uuid nueva).
        ...(overwrite ? {} : { preconditionOpts: { ifGenerationMatch: 0 } }),
      });
    } catch (error) {
      throw Object.assign(new Error('Storage upload failed'), { cause: error });
    }
  };
  return {
    put: (input) => upload(input, false),
    upsert: (input) => upload(input, true),
    async get({ tenantId, key }) {
      const target = file(tenantId, key);
      try {
        const [data] = await target.download();
        return new Uint8Array(data);
      } catch (error) {
        if (isNotFound(error)) return null;
        throw Object.assign(new Error('Storage download failed'), { cause: error });
      }
    },
    async getSignedUrl({ tenantId, key, expiresInSeconds, downloadName }) {
      const target = file(tenantId, key);
      try {
        const [url] = await target.getSignedUrl({
          version: 'v4',
          action: 'read',
          expires: Date.now() + expiresInSeconds * 1000,
          ...(downloadName ? { responseDisposition: attachmentDisposition(downloadName) } : {}),
        });
        return url;
      } catch (error) {
        throw Object.assign(new Error('Storage signed URL failed'), { cause: error });
      }
    },
    async remove({ tenantId, key }) {
      const target = file(tenantId, key);
      try {
        await target.delete({ ignoreNotFound: true });
      } catch (error) {
        throw Object.assign(new Error('Storage remove failed'), { cause: error });
      }
    },
    publicUrl({ tenantId, key }) {
      const path = objectPath(tenantId, key).split('/').map(encodeURIComponent).join('/');
      return `https://storage.googleapis.com/${options.bucket}/${path}`;
    },
  };
}
