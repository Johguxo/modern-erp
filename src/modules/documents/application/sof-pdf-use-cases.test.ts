// E5-H1 · generateSofPdf y getSofPdf con fakes de los puertos.
import { describe, expect, it } from 'vitest';

import { NotFoundError } from '@/shared/errors';
import type { FileStorage } from '@/shared/ports/file-storage';
import { makeCtx } from '@tests/support/ctx';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';

import type { StoredFile } from '../domain/file';
import type { SofSource } from '../domain/sof-pdf';

import { generateSofPdf } from './generate-sof-pdf';
import { getSofPdf } from './get-sof-pdf';
import type { FileRepository, GenerateSofPdfDeps, NewFile, PdfRenderInput } from './ports';

const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
const ctx = makeCtx();

const baseSource: SofSource = {
  id: REQUEST_ID,
  number: 'SOF-0001',
  status: 'approved',
  version: 2,
  currency: 'PEN',
  totalAmount: '10.00',
  reason: null,
  requesterName: 'Ana',
  costCenterLabel: null,
  equipmentLabel: null,
  createdAt: '2026-11-20T10:00:00.000Z',
  submittedAt: '2026-11-20T11:00:00.000Z',
  approvedAt: '2026-11-21T11:00:00.000Z',
  lines: [],
  timeline: [],
};

function setup(source: Partial<SofSource> = {}, existing: StoredFile[] = []) {
  const stored = [...existing];
  const uploads: { key: string; size: number }[] = [];
  const renders: PdfRenderInput[] = [];
  const signed: { key: string; downloadName?: string; expiresInSeconds: number }[] = [];
  let signFails = false;
  const files: FileRepository = {
    listByEntity: () => Promise.resolve([...stored]),
    insert: (tenantId, file: NewFile) => {
      if (stored.some((f) => f.storagePath === file.storagePath)) return Promise.resolve(null);
      const row: StoredFile = {
        id: `file-${stored.length + 1}`,
        tenantId,
        ...file,
        createdAt: new Date('2026-11-21T12:00:00.000Z'),
      };
      stored.push(row);
      return Promise.resolve(row);
    },
  };
  const storage: FileStorage = {
    put: () => Promise.resolve(),
    upsert: ({ key, body }) => {
      uploads.push({ key, size: body.byteLength });
      return Promise.resolve();
    },
    get: () => Promise.resolve(null),
    remove: () => Promise.resolve(),
    getSignedUrl: ({ key, downloadName, expiresInSeconds }) => {
      if (signFails) return Promise.reject(new Error('missing'));
      signed.push({ key, downloadName, expiresInSeconds });
      return Promise.resolve(`https://signed.test/${key}`);
    },
  };
  const logger = new CapturingLogger();
  const deps: GenerateSofPdfDeps = {
    files,
    storage,
    logger,
    clock: new FixedClock(new Date('2026-11-22T09:00:00.000Z')),
    source: { load: () => Promise.resolve({ ...baseSource, ...source }) },
    brand: {
      load: () => Promise.resolve({ name: 'Genrent', primaryColor: null, logo: null }),
    },
    renderer: {
      render: (input) => {
        renders.push(input);
        return Promise.resolve(new Uint8Array([37, 80, 68, 70]));
      },
    },
  };
  return {
    deps,
    stored,
    uploads,
    renders,
    signed,
    logger,
    failSigning: () => {
      signFails = true;
    },
  };
}

const existingFile = (version: number): StoredFile => ({
  id: 'old',
  tenantId: ctx.tenantId,
  entityType: 'request',
  entityId: REQUEST_ID,
  kind: 'pdf',
  storagePath: `request/${REQUEST_ID}/sof-v${version}.pdf`,
  mimeType: 'application/pdf',
  sizeBytes: 4,
  sourceVersion: version,
  createdAt: new Date('2026-11-21T10:00:00.000Z'),
});

describe('generateSofPdf', () => {
  it('genera, sube y registra el PDF de la versión vigente', async () => {
    const t = setup();
    const outcome = await generateSofPdf(ctx, { requestId: REQUEST_ID }, t.deps);

    expect(outcome).toEqual({ status: 'generated', version: 2, sizeBytes: 4 });
    expect(t.uploads).toEqual([{ key: `request/${REQUEST_ID}/sof-v2.pdf`, size: 4 }]);
    expect(t.stored).toHaveLength(1);
    expect(t.stored[0]).toMatchObject({ sourceVersion: 2, kind: 'pdf', sizeBytes: 4 });
    expect(t.renders[0]?.timezone).toBe('America/Lima');
    expect(t.renders[0]?.model.watermark).toBeNull();
  });

  it('es idempotente: con el archivo vigente no renderiza ni sube', async () => {
    const t = setup({}, [existingFile(2)]);
    expect(await generateSofPdf(ctx, { requestId: REQUEST_ID }, t.deps)).toEqual({
      status: 'exists',
      version: 2,
    });
    expect(t.renders).toHaveLength(0);
    expect(t.uploads).toHaveLength(0);
  });

  it('una versión nueva genera otro archivo y conserva el anterior', async () => {
    const t = setup({ version: 3 }, [existingFile(2)]);
    await generateSofPdf(ctx, { requestId: REQUEST_ID }, t.deps);
    expect(t.stored.map((f) => f.sourceVersion)).toEqual([2, 3]);
  });

  it.each(['draft', 'in_approval', 'changes_requested', 'rejected', 'cancelled'] as const)(
    'no genera nada en %s',
    async (status) => {
      const t = setup({ status });
      expect(await generateSofPdf(ctx, { requestId: REQUEST_ID }, t.deps)).toEqual({
        status: 'skipped',
        reason: 'status',
      });
      expect(t.uploads).toHaveLength(0);
    },
  );

  it('si no encuentra el SOF, propaga NotFoundError', async () => {
    const t = setup();
    const deps: GenerateSofPdfDeps = {
      ...t.deps,
      source: { load: () => Promise.reject(new NotFoundError({ message: 'x' })) },
    };
    await expect(generateSofPdf(ctx, { requestId: REQUEST_ID }, deps)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('getSofPdf', () => {
  it('aprobado con archivo vigente → URL firmada de 60 s con el nombre de descarga', async () => {
    const t = setup({}, [existingFile(2)]);
    const out = await getSofPdf(ctx, { id: REQUEST_ID }, t.deps);
    expect(out).toEqual({
      kind: 'redirect',
      url: `https://signed.test/request/${REQUEST_ID}/sof-v2.pdf`,
    });
    expect(t.signed[0]).toMatchObject({ expiresInSeconds: 60, downloadName: 'SOF-0001.pdf' });
    expect(t.renders).toHaveLength(0);
  });

  it('borrador → al vuelo con marca de agua y sin subir nada', async () => {
    const t = setup({ status: 'draft', number: null });
    const out = await getSofPdf(ctx, { id: REQUEST_ID }, t.deps);
    expect(out).toMatchObject({ kind: 'inline', fileName: 'SOF-borrador.pdf' });
    expect(t.renders[0]?.model.watermark).toBe('draft');
    expect(t.uploads).toHaveLength(0);
    expect(t.logger.entries).toHaveLength(0);
  });

  it('aprobado sin archivo vigente → al vuelo sin marca, con un aviso y sin encolar', async () => {
    const t = setup({}, [existingFile(1)]);
    const out = await getSofPdf(ctx, { id: REQUEST_ID }, t.deps);
    expect(out.kind).toBe('inline');
    expect(t.renders[0]?.model.watermark).toBeNull();
    expect(t.logger.entries.filter((e) => e.level === 'warn')).toHaveLength(1);
    expect(t.uploads).toHaveLength(0);
  });

  it('si la URL firmada falla, genera al vuelo', async () => {
    const t = setup({}, [existingFile(2)]);
    t.failSigning();
    const out = await getSofPdf(ctx, { id: REQUEST_ID }, t.deps);
    expect(out.kind).toBe('inline');
    expect(t.logger.entries.some((e) => e.level === 'warn')).toBe(true);
  });

  it('rechazado y anulado llevan su marca', async () => {
    for (const [status, mark] of [
      ['rejected', 'rejected'],
      ['cancelled', 'cancelled'],
    ] as const) {
      const t = setup({ status });
      await getSofPdf(ctx, { id: REQUEST_ID }, t.deps);
      expect(t.renders[0]?.model.watermark).toBe(mark);
    }
  });
});
