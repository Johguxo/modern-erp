// ADR-013 · La composición elige el proveedor de archivos por entorno.
import { describe, expect, it } from 'vitest';

import { createFileStorage, STORAGE_BUCKETS } from './file-storage';

const TENANT = '0f8fad5b-d9cb-469f-a165-70867728950e';
const gcs = {
  FILE_STORAGE_PROVIDER: 'gcs',
  GCP_SERVICE_ACCOUNT_KEY_B64: 'Y2xhdmU=',
  GCS_BUCKET_DOCUMENTS: 'docs-bucket',
  GCS_BUCKET_BRAND_ASSETS: 'brand-bucket',
} as const;

describe('createFileStorage', () => {
  it('con gcs usa el bucket de GCS de cada bucket lógico, sin crear el cliente', () => {
    expect(
      createFileStorage('brand-assets', gcs).publicUrl({ tenantId: TENANT, key: 'brand/a.png' }),
    ).toBe(`https://storage.googleapis.com/brand-bucket/${TENANT}/brand/a.png`);
    expect(
      createFileStorage('documents', gcs).publicUrl({ tenantId: TENANT, key: 'r/a.pdf' }),
    ).toBe(`https://storage.googleapis.com/docs-bucket/${TENANT}/r/a.pdf`);
  });

  it('con gcs y sin el nombre del bucket lanza un error técnico', () => {
    expect(() =>
      createFileStorage('documents', { ...gcs, GCS_BUCKET_DOCUMENTS: undefined }),
    ).toThrow('Missing GCS_BUCKET_DOCUMENTS');
  });

  it('con supabase crea el adaptador sin tocar el entorno ni la red', () => {
    expect(
      createFileStorage('documents', {
        FILE_STORAGE_PROVIDER: 'supabase',
        GCP_SERVICE_ACCOUNT_KEY_B64: undefined,
        GCS_BUCKET_DOCUMENTS: undefined,
        GCS_BUCKET_BRAND_ASSETS: undefined,
      }),
    ).toBeDefined();
  });

  it('los límites de cada bucket coinciden con supabase/config.toml', () => {
    expect(STORAGE_BUCKETS.documents.limits).toEqual({
      maxBytes: 10 * 1024 * 1024,
      contentTypes: ['application/pdf'],
    });
    expect(STORAGE_BUCKETS['brand-assets'].limits).toEqual({
      maxBytes: 512 * 1024,
      contentTypes: ['image/png', 'image/jpeg', 'image/webp'],
    });
  });
});
