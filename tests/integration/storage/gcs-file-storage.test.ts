// E7-H5 (ADR-013) · Adaptador de GCS contra un bucket real DE PRUEBA. Se omite si faltan
// GCP_SERVICE_ACCOUNT_KEY_B64 o GCS_TEST_BUCKET (CI no los tiene: ahí solo corre Supabase local).
// NUNCA contra los buckets de producción: si el nombre contiene `prod` o coincide con un bucket de la app, la prueba falla.
// Para correrla, ver docs/setup/arranque.md (§ Producción (GCS, ADR-013)).
import { randomUUID } from 'node:crypto';

import { afterAll, describe, expect, it } from 'vitest';

import { STORAGE_BUCKETS } from '@/composition/file-storage';
import { createGcsFileStorage } from '@/shared/adapters/gcs-file-storage';
import type { PublicFileStorage } from '@/shared/ports/file-storage';

const keyB64 = process.env.GCP_SERVICE_ACCOUNT_KEY_B64;
const bucket = process.env.GCS_TEST_BUCKET;
const enabled = Boolean(keyB64 && bucket);

const appBuckets = [process.env.GCS_BUCKET_DOCUMENTS, process.env.GCS_BUCKET_BRAND_ASSETS];
if (bucket && (/prod/i.test(bucket) || appBuckets.includes(bucket))) {
  throw new Error(`GCS_TEST_BUCKET (${bucket}) parece un bucket de producción: usa uno de prueba.`);
}

const PDF = new TextEncoder().encode('%PDF-1.4 prueba GCS');

describe.skipIf(!enabled)('Google Cloud Storage (bucket de prueba)', () => {
  const storage: PublicFileStorage = createGcsFileStorage({
    bucket: bucket ?? '',
    cacheControlSeconds: 60,
    limits: STORAGE_BUCKETS.documents.limits,
    serviceAccountKeyB64: keyB64 ?? '',
  });
  const created: { tenantId: string; key: string }[] = [];

  function newObject() {
    const object = { tenantId: randomUUID(), key: `request/${randomUUID()}/sof-v1.pdf` };
    created.push(object);
    return object;
  }

  afterAll(async () => {
    for (const object of created) await storage.remove(object);
  });

  it('put falla si el objeto existe; upsert lo reemplaza; get, remove y 404', async () => {
    const object = newObject();
    await storage.put({ ...object, body: PDF, contentType: 'application/pdf' });
    expect(await storage.get(object)).toEqual(PDF);

    await expect(
      storage.put({ ...object, body: PDF, contentType: 'application/pdf' }),
    ).rejects.toThrow('Storage upload failed');

    const next = new TextEncoder().encode('%PDF-1.4 reemplazo');
    await storage.upsert({ ...object, body: next, contentType: 'application/pdf' });
    expect(await storage.get(object)).toEqual(next);

    await storage.remove(object);
    expect(await storage.get(object)).toBeNull();
    // Borrar lo que no existe no falla.
    await storage.remove(object);
  });

  it('la URL firmada V4 sirve el PDF con su nombre de descarga y la caché configurada', async () => {
    const object = newObject();
    await storage.upsert({ ...object, body: PDF, contentType: 'application/pdf' });

    const url = await storage.getSignedUrl({
      ...object,
      expiresInSeconds: 60,
      downloadName: 'SOF-0001 ñandú.pdf',
    });
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toContain('SOF-0001');
    expect(response.headers.get('content-disposition')).toContain("filename*=UTF-8''");
    expect(response.headers.get('cache-control')).toContain('max-age=60');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF);
  });

  it('aislamiento entre tenants: otro tenant no ve el archivo, ni por get ni por URL firmada', async () => {
    const object = newObject();
    await storage.upsert({ ...object, body: PDF, contentType: 'application/pdf' });
    const other = { tenantId: randomUUID(), key: object.key };

    expect(await storage.get(other)).toBeNull();
    const otherUrl = await storage.getSignedUrl({ ...other, expiresInSeconds: 60 });
    expect((await fetch(otherUrl)).status).toBe(404);
  });

  it('no sube lo que pasa los límites de la aplicación', async () => {
    await expect(
      storage.put({
        ...newObject(),
        body: new Uint8Array(1),
        contentType: 'image/svg+xml',
      }),
    ).rejects.toThrow('Storage content type not allowed');
  });
});
