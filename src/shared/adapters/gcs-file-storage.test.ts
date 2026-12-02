// ADR-013 · Adaptador de GCS con un cliente falso: rutas, precondición de put, 404, URL firmada y límites.
import { describe, expect, it } from 'vitest';

import {
  attachmentDisposition,
  createGcsFileStorage,
  decodeServiceAccountKey,
  type GcsClient,
  type GcsFile,
} from './gcs-file-storage';

const TENANT = '0f8fad5b-d9cb-469f-a165-70867728950e';
const LIMITS = { maxBytes: 1024, contentTypes: ['image/png', 'application/pdf'] };
const body = new Uint8Array([1, 2, 3]);

interface Recorded {
  buckets: string[];
  paths: string[];
  saves: { data: Uint8Array; options: Parameters<GcsFile['save']>[1] }[];
  signs: Parameters<GcsFile['getSignedUrl']>[0][];
  deletes: Parameters<GcsFile['delete']>[0][];
}

function fake(overrides: Partial<GcsFile> = {}): { client: GcsClient; rec: Recorded } {
  const rec: Recorded = { buckets: [], paths: [], saves: [], signs: [], deletes: [] };
  const client: GcsClient = {
    bucket(name) {
      rec.buckets.push(name);
      return {
        file(path) {
          rec.paths.push(path);
          return {
            save: (data, options) => {
              rec.saves.push({ data, options });
              return Promise.resolve();
            },
            download: () => Promise.resolve([body]),
            delete: (options) => {
              rec.deletes.push(options);
              return Promise.resolve();
            },
            getSignedUrl: (config) => {
              rec.signs.push(config);
              return Promise.resolve(['https://signed.test/x']);
            },
            ...overrides,
          };
        },
      };
    },
  };
  return { client, rec };
}

function build(client: GcsClient, cacheControlSeconds?: number) {
  return createGcsFileStorage({
    bucket: 'mi-bucket',
    limits: LIMITS,
    storage: client,
    ...(cacheControlSeconds === undefined ? {} : { cacheControlSeconds }),
  });
}

const input = { tenantId: TENANT, key: 'request/a/x.pdf' };
const failWith = (code: number) => () => Promise.reject(Object.assign(new Error('x'), { code }));

describe('createGcsFileStorage', () => {
  it('put sube dentro de la carpeta del tenant, con ifGenerationMatch 0 y sin resumable', async () => {
    const { client, rec } = fake();
    await build(client, 60).put({ ...input, body, contentType: 'application/pdf' });
    expect(rec.buckets).toEqual(['mi-bucket']);
    expect(rec.paths).toEqual([`${TENANT}/request/a/x.pdf`]);
    expect(rec.saves[0]?.data).toBe(body);
    expect(rec.saves[0]?.options).toEqual({
      contentType: 'application/pdf',
      resumable: false,
      metadata: { cacheControl: 'max-age=60' },
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  });

  it('upsert sobrescribe (sin precondición) y la caché por defecto es un año', async () => {
    const { client, rec } = fake();
    await build(client).upsert({ ...input, body, contentType: 'application/pdf' });
    expect(rec.saves[0]?.options.preconditionOpts).toBeUndefined();
    expect(rec.saves[0]?.options.metadata.cacheControl).toBe('max-age=31536000');
  });

  it('con privateCache el Cache-Control es private', async () => {
    const { client, rec } = fake();
    await createGcsFileStorage({
      bucket: 'mi-bucket',
      limits: LIMITS,
      storage: client,
      cacheControlSeconds: 60,
      privateCache: true,
    }).upsert({ ...input, body, contentType: 'application/pdf' });
    expect(rec.saves[0]?.options.metadata.cacheControl).toBe('private, max-age=60');
  });

  it('put envuelve el fallo de GCS en un error técnico', async () => {
    const { client } = fake({ save: failWith(412) });
    await expect(
      build(client).put({ ...input, body, contentType: 'application/pdf' }),
    ).rejects.toThrow('Storage upload failed');
  });

  it('rechaza una clave fuera de la carpeta del tenant sin tocar el cliente', async () => {
    const { client, rec } = fake();
    await expect(
      build(client).put({
        tenantId: TENANT,
        key: '../x.pdf',
        body,
        contentType: 'application/pdf',
      }),
    ).rejects.toThrow('Invalid storage key');
    expect(rec.paths).toEqual([]);
  });

  it('rechaza lo que pasa los límites sin tocar el cliente', async () => {
    const { client, rec } = fake();
    const storage = build(client);
    await expect(
      storage.put({ ...input, body: new Uint8Array(1025), contentType: 'application/pdf' }),
    ).rejects.toThrow('Storage file too large');
    await expect(storage.upsert({ ...input, body, contentType: 'image/svg+xml' })).rejects.toThrow(
      'Storage content type not allowed',
    );
    expect(rec.saves).toEqual([]);
  });

  it('get devuelve los bytes, null ante un 404 y lanza ante otro error', async () => {
    expect(await build(fake().client).get(input)).toEqual(body);

    const missing = fake({ download: failWith(404) });
    expect(await build(missing.client).get(input)).toBeNull();

    const broken = fake({ download: failWith(500) });
    await expect(build(broken.client).get(input)).rejects.toThrow('Storage download failed');
  });

  it('remove ignora los objetos ausentes', async () => {
    const { client, rec } = fake();
    await build(client).remove(input);
    expect(rec.deletes).toEqual([{ ignoreNotFound: true }]);
  });

  it('getSignedUrl firma V4 de lectura que vence en expiresInSeconds; con nombre, adjunta', async () => {
    const { client, rec } = fake();
    const storage = build(client);
    const before = Date.now();
    await storage.getSignedUrl({ ...input, expiresInSeconds: 60 });
    const url = await storage.getSignedUrl({
      ...input,
      expiresInSeconds: 60,
      downloadName: 'SOF-0001.pdf',
    });
    const after = Date.now();
    expect(url).toBe('https://signed.test/x');
    const [plain, named] = rec.signs;
    expect(plain).toMatchObject({ version: 'v4', action: 'read' });
    expect(plain?.responseDisposition).toBeUndefined();
    expect(plain?.expires).toBeGreaterThanOrEqual(before + 60_000);
    expect(plain?.expires).toBeLessThanOrEqual(after + 60_000);
    expect(named?.responseDisposition).toBe(
      `attachment; filename="SOF-0001.pdf"; filename*=UTF-8''SOF-0001.pdf`,
    );
  });

  it('publicUrl codifica cada segmento y no crea el cliente', () => {
    const storage = createGcsFileStorage({ bucket: 'logos', limits: LIMITS });
    expect(storage.publicUrl({ tenantId: TENANT, key: 'brand/logo-a.png' })).toBe(
      `https://storage.googleapis.com/logos/${TENANT}/brand/logo-a.png`,
    );
    expect(() => storage.publicUrl({ tenantId: TENANT, key: '../x.png' })).toThrow(
      'Invalid storage key',
    );
  });

  it('sin cliente ni clave, lanza un error técnico al usarlo', async () => {
    const storage = createGcsFileStorage({ bucket: 'logos', limits: LIMITS });
    await expect(storage.get(input)).rejects.toThrow('Missing GCP service account key');
  });
});

describe('attachmentDisposition', () => {
  it('lleva un nombre ASCII y su versión UTF-8', () => {
    expect(attachmentDisposition('Solicitud ñandú.pdf')).toBe(
      `attachment; filename="Solicitud _and_.pdf"; filename*=UTF-8''Solicitud%20%C3%B1and%C3%BA.pdf`,
    );
  });

  it('neutraliza comillas, barras y apóstrofos', () => {
    expect(attachmentDisposition(`a"b\\c'd.pdf`)).toBe(
      `attachment; filename="a_b_c'd.pdf"; filename*=UTF-8''a%22b%5Cc%27d.pdf`,
    );
  });

  it('tolera sustitutos sueltos', () => {
    expect(() => attachmentDisposition('a\ud800.pdf')).not.toThrow();
  });
});

describe('decodeServiceAccountKey', () => {
  const key = {
    client_email: 'sa@p.iam.gserviceaccount.com',
    private_key: 'PRIVADA',
    project_id: 'p',
  };
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64');

  it('decodifica la clave', () => {
    expect(decodeServiceAccountKey(b64(key))).toEqual(key);
  });

  it.each([
    ['no es base64 de un JSON', 'no-es-json'],
    ['no es un objeto', b64('texto')],
    ['no trae private_key', b64({ client_email: 'a@b.c' })],
  ])('rechaza una clave que %s, sin filtrarla ni encadenar la causa', (_name, value) => {
    let error: unknown;
    try {
      decodeServiceAccountKey(value);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    const failure = error as Error;
    expect(failure.message).toBe('Invalid GCP service account key');
    expect(failure.cause).toBeUndefined();
    expect(failure.message).not.toContain(value);
  });
});
