// E1-H5 · Ruta de los archivos en Storage: siempre dentro de la carpeta del tenant.
import { describe, expect, it } from 'vitest';

import { objectPath } from './storage-path';
import { createSupabaseFileStorage } from './supabase-file-storage';

const TENANT = '0f8fad5b-d9cb-469f-a165-70867728950e';
const LIMITS = { maxBytes: 1024, contentTypes: ['image/png', 'application/pdf'] };

describe('objectPath', () => {
  it('antepone el tenant', () => {
    expect(objectPath(TENANT, 'brand/logo-abc.png')).toBe(`${TENANT}/brand/logo-abc.png`);
  });

  it.each([
    '../otro/logo.png',
    'brand/../../x.png',
    '/brand/logo.png',
    'brand\\logo.png',
    'brand//logo.png',
    'Brand/Logo.PNG',
    'brand/',
    '',
    'brand/logo .png',
  ])('rechaza la clave %j', (key) => {
    expect(() => objectPath(TENANT, key)).toThrow('Invalid storage key');
  });

  it('rechaza un tenant que no es uuid', () => {
    expect(() => objectPath('..', 'brand/logo.png')).toThrow('Invalid tenant id');
  });
});

describe('createSupabaseFileStorage', () => {
  it('sube, borra y arma la URL siempre dentro de la carpeta del tenant', async () => {
    const calls: unknown[][] = [];
    const fakeBucket = {
      upload: (...args: unknown[]) => {
        calls.push(['upload', ...args]);
        return Promise.resolve({ error: null });
      },
      remove: (...args: unknown[]) => {
        calls.push(['remove', ...args]);
        return Promise.resolve({ error: null });
      },
      createSignedUrl: () => Promise.resolve({ data: { signedUrl: 'signed' }, error: null }),
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
    };
    const fromCalls: string[] = [];
    const storage = createSupabaseFileStorage({
      bucket: 'brand-assets',
      limits: LIMITS,
      client: {
        storage: {
          from: (name: string) => {
            fromCalls.push(name);
            return fakeBucket;
          },
        },
      } as unknown as Parameters<typeof createSupabaseFileStorage>[0]['client'],
    });
    const body = new Uint8Array([1]);

    await storage.put({
      tenantId: TENANT,
      key: 'brand/logo-a.png',
      body,
      contentType: 'image/png',
    });
    await storage.remove({ tenantId: TENANT, key: 'brand/logo-a.png' });
    const url = storage.publicUrl({ tenantId: TENANT, key: 'brand/logo-a.png' });

    expect(fromCalls.every((name) => name === 'brand-assets')).toBe(true);
    expect(calls[0]).toEqual([
      'upload',
      `${TENANT}/brand/logo-a.png`,
      body,
      { contentType: 'image/png', cacheControl: '31536000', upsert: false },
    ]);
    expect(calls[1]).toEqual(['remove', [`${TENANT}/brand/logo-a.png`]]);
    expect(url).toBe(`https://cdn.test/${TENANT}/brand/logo-a.png`);
    await expect(
      storage.put({ tenantId: TENANT, key: '../x.png', body, contentType: 'image/png' }),
    ).rejects.toThrow('Invalid storage key');
  });
});

describe('createSupabaseFileStorage · E5-H1', () => {
  const body = new Uint8Array([1, 2, 3]);
  function build(bucket: Record<string, unknown>) {
    return createSupabaseFileStorage({
      bucket: 'documents',
      limits: LIMITS,
      client: {
        storage: { from: () => bucket },
      } as unknown as Parameters<typeof createSupabaseFileStorage>[0]['client'],
    });
  }

  it('upsert sube con upsert: true', async () => {
    const calls: unknown[][] = [];
    const storage = build({
      upload: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve({ error: null });
      },
    });
    await storage.upsert({
      tenantId: TENANT,
      key: 'request/a/sof-v1.pdf',
      body,
      contentType: 'application/pdf',
    });
    expect(calls[0]).toEqual([
      `${TENANT}/request/a/sof-v1.pdf`,
      body,
      { contentType: 'application/pdf', cacheControl: '31536000', upsert: true },
    ]);
  });

  it('get devuelve los bytes, null si no existe y lanza ante otro error', async () => {
    const ok = build({
      download: () => Promise.resolve({ data: new Blob([body]), error: null }),
    });
    expect(await ok.get({ tenantId: TENANT, key: 'request/a/x.pdf' })).toEqual(body);

    const missing = build({
      download: () =>
        Promise.resolve({ data: null, error: { status: 400, message: 'Object not found' } }),
    });
    expect(await missing.get({ tenantId: TENANT, key: 'request/a/x.pdf' })).toBeNull();

    const badRequest = build({
      download: () =>
        Promise.resolve({ data: null, error: { status: 400, message: 'Bad bucket' } }),
    });
    await expect(badRequest.get({ tenantId: TENANT, key: 'request/a/x.pdf' })).rejects.toThrow(
      'Storage download failed',
    );

    const broken = build({
      download: () => Promise.resolve({ data: null, error: { status: 500, message: 'x' } }),
    });
    await expect(broken.get({ tenantId: TENANT, key: 'request/a/x.pdf' })).rejects.toThrow(
      'Storage download failed',
    );
  });

  it('cacheControlSeconds define la caché de cada subida (privado: 60 s)', async () => {
    const calls: unknown[][] = [];
    const storage = createSupabaseFileStorage({
      bucket: 'documents',
      limits: LIMITS,
      cacheControlSeconds: 60,
      client: {
        storage: {
          from: () => ({
            upload: (...args: unknown[]) => {
              calls.push(args);
              return Promise.resolve({ error: null });
            },
          }),
        },
      } as unknown as Parameters<typeof createSupabaseFileStorage>[0]['client'],
    });
    await storage.put({
      tenantId: TENANT,
      key: 'request/a/sof-v1.pdf',
      body,
      contentType: 'application/pdf',
    });
    expect(calls[0]?.[2]).toMatchObject({ cacheControl: '60' });
  });

  it('rechaza un archivo que pasa los límites sin tocar el cliente', async () => {
    const calls: unknown[][] = [];
    const storage = build({
      upload: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve({ error: null });
      },
    });
    const input = { tenantId: TENANT, key: 'request/a/x.pdf' };
    await expect(
      storage.put({ ...input, body: new Uint8Array(1025), contentType: 'application/pdf' }),
    ).rejects.toThrow('Storage file too large');
    await expect(storage.upsert({ ...input, body, contentType: 'image/svg+xml' })).rejects.toThrow(
      'Storage content type not allowed',
    );
    expect(calls).toEqual([]);
  });

  it('rechaza claves con segmentos ocultos ("/.")', () => {
    expect(() => objectPath(TENANT, 'request/./x.pdf')).toThrow('Invalid storage key');
    expect(() => objectPath(TENANT, 'request/.x.pdf')).toThrow('Invalid storage key');
    expect(() => objectPath(TENANT, '/request/x.pdf')).toThrow('Invalid storage key');
  });

  it('getSignedUrl pasa el nombre de descarga solo si se pide', async () => {
    const calls: unknown[][] = [];
    const storage = build({
      createSignedUrl: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve({ data: { signedUrl: 'signed' }, error: null });
      },
    });
    const base = { tenantId: TENANT, key: 'request/a/x.pdf', expiresInSeconds: 60 };
    await storage.getSignedUrl(base);
    await storage.getSignedUrl({ ...base, downloadName: 'SOF-0001.pdf' });
    expect(calls[0]).toEqual([`${TENANT}/request/a/x.pdf`, 60, undefined]);
    expect(calls[1]).toEqual([`${TENANT}/request/a/x.pdf`, 60, { download: 'SOF-0001.pdf' }]);
  });
});
