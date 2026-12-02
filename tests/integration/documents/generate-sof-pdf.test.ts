// E5-H1 · Flujo del job `documents.render-pdf` con la base real y el motor de aprobaciones: genera el
// PDF al quedar aprobado, es idempotente (un reintento no duplica), una corrección que mantiene el
// SOF aprobado deja una versión nueva sin tocar la anterior, y la descarga redirige solo cuando hay
// archivo de la versión vigente. El Storage es en memoria; el bucket real se prueba aparte y se
// omite si Supabase local no está levantado.
import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { documentsExtras } from '@/composition/documents';
import { closeDatabases, getDbAdmin } from '@/db/admin';
import { files } from '@/db/schema';
import { withTenant } from '@/db/with-tenant';
import {
  createGenerateSofPdfDeps,
  createGetSofPdfDeps,
  createRenderPdfJobHandler,
  getSofPdf,
} from '@/modules/documents';
import {
  correctLine,
  createDraft,
  type CorrectLineInput,
  type RequestView,
} from '@/modules/requests';
import { STORAGE_BUCKETS } from '@/composition/file-storage';
import { createSupabaseFileStorage } from '@/shared/adapters/supabase-file-storage';
import type { PublicFileStorage } from '@/shared/ports/file-storage';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';

import {
  decideAs,
  seedApprovalWorld,
  sendRequest,
  storedSteps,
  type ApprovalWorld,
} from '../helpers/approvals-fixtures';
import { createIdentityFixtures } from '../helpers/identity-fixtures';
import { addMember, draftInput, runRequests, type Member } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
const logger = new CapturingLogger();
const clock = new FixedClock(new Date('2026-11-26T15:00:00.000Z'));
const PDF_HEADER = '%PDF-';

let W: ApprovalWorld;
let B: ApprovalWorld;
let carla: Member;

/** Storage en memoria: guarda lo subido y firma URLs falsas. */
function memoryStorage() {
  const objects = new Map<string, Uint8Array>();
  const uploads: string[] = [];
  const storage: PublicFileStorage = {
    put: ({ tenantId, key, body }) => {
      objects.set(`${tenantId}/${key}`, body);
      uploads.push(`${tenantId}/${key}`);
      return Promise.resolve();
    },
    upsert: ({ tenantId, key, body }) => {
      objects.set(`${tenantId}/${key}`, body);
      uploads.push(`${tenantId}/${key}`);
      return Promise.resolve();
    },
    get: ({ tenantId, key }) => Promise.resolve(objects.get(`${tenantId}/${key}`) ?? null),
    remove: ({ tenantId, key }) => {
      objects.delete(`${tenantId}/${key}`);
      return Promise.resolve();
    },
    getSignedUrl: ({ tenantId, key, expiresInSeconds }) =>
      Promise.resolve(`https://signed.test/${tenantId}/${key}?t=${expiresInSeconds}`),
    publicUrl: ({ tenantId, key }) => `https://public.test/${tenantId}/${key}`,
  };
  return { storage, objects, uploads };
}

beforeAll(async () => {
  W = await seedApprovalWorld(fx);
  B = await seedApprovalWorld(fx);
  carla = await addMember(fx, W.world, {
    fullName: 'Carla Corrección',
    permissions: ['requests.correct_line', 'requests.read_all'],
    roles: ['warehouse'],
  });
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

const stored = (requestId: string) =>
  getDbAdmin().select().from(files).where(eq(files.entityId, requestId));

async function approvedRequest(world: ApprovalWorld): Promise<RequestView> {
  const sent = await sendRequest(world.world);
  const [first] = await storedSteps(sent.id);
  if (!first) throw new Error('sin paso');
  const afterAna = await decideAs(world.ana, {
    id: sent.id,
    version: sent.version,
    stepId: first.id,
    decision: 'approve',
  });
  const second = (await storedSteps(sent.id))[1];
  if (!second) throw new Error('sin segundo paso');
  return decideAs(world.luis, {
    id: sent.id,
    version: afterAna.version,
    stepId: second.id,
    decision: 'approve',
  });
}

/** Corre el job como lo haría el worker, con el Storage en memoria. */
function runJob(
  memory: ReturnType<typeof memoryStorage>,
  world: ApprovalWorld,
  request: RequestView,
) {
  const handler = createRenderPdfJobHandler({
    logger,
    deps: (tx) =>
      createGenerateSofPdfDeps(
        tx,
        documentsExtras(
          tx,
          { clock, logger },
          { storage: memory.storage, brandStorage: memory.storage },
        ),
      ),
  });
  return handler({
    id: randomUUID(),
    payload: {
      tenantId: world.world.tenantId,
      userId: world.luis.userId,
      requestId: request.id,
      version: request.version,
    },
  });
}

const download = (
  memory: ReturnType<typeof memoryStorage>,
  member: Pick<Member, 'ctx'>,
  id: string,
) =>
  withTenant(member.ctx, (tx) =>
    getSofPdf(
      member.ctx,
      { id },
      createGetSofPdfDeps(
        tx,
        documentsExtras(
          tx,
          { clock, logger },
          { storage: memory.storage, brandStorage: memory.storage },
        ),
      ),
    ),
  );

describe('job documents.render-pdf', () => {
  it('genera el PDF del SOF aprobado, lo guarda y lo registra con su versión', async () => {
    const memory = memoryStorage();
    const approved = await approvedRequest(W);
    expect(approved.status).toBe('approved');

    await runJob(memory, W, approved);

    const rows = await stored(approved.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenantId: W.world.tenantId,
      kind: 'pdf',
      mimeType: 'application/pdf',
      sourceVersion: approved.version,
      storagePath: `request/${approved.id}/sof-v${approved.version}.pdf`,
    });
    const body = memory.objects.get(`${W.world.tenantId}/${rows[0]?.storagePath}`);
    expect(new TextDecoder().decode(body?.subarray(0, 5))).toBe(PDF_HEADER);
    expect(rows[0]?.sizeBytes).toBe(body?.byteLength);
  });

  it('es idempotente: un reintento no sube ni registra otra vez', async () => {
    const memory = memoryStorage();
    const approved = await approvedRequest(W);

    await runJob(memory, W, approved);
    await runJob(memory, W, approved);

    expect(memory.uploads).toHaveLength(1);
    expect(await stored(approved.id)).toHaveLength(1);
  });

  it('una corrección que mantiene el SOF aprobado deja una versión nueva y conserva la anterior', async () => {
    const memory = memoryStorage();
    const approved = await approvedRequest(W);
    await runJob(memory, W, approved);

    const line = approved.lines[0];
    if (!line) throw new Error('sin línea');
    const input: CorrectLineInput = {
      id: approved.id,
      version: approved.version,
      reason: 'Equipo mal registrado',
      change: {
        type: 'update',
        lineId: line.id,
        productId: line.productId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        equipmentId: null,
        notes: line.notes,
      },
    };
    const corrected = await runRequests(carla.ctx, (deps) => correctLine(carla.ctx, input, deps));
    expect(corrected).toMatchObject({ status: 'approved', version: approved.version + 1 });

    await runJob(memory, W, corrected);

    const rows = await stored(approved.id);
    expect(rows.map((row) => row.sourceVersion).sort()).toEqual([
      approved.version,
      corrected.version,
    ]);
    expect(memory.uploads).toHaveLength(2);
  });

  it('un SOF que no está aprobado no genera nada', async () => {
    const memory = memoryStorage();
    const sent = await sendRequest(W.world);
    await runJob(memory, W, sent);
    expect(await stored(sent.id)).toHaveLength(0);
    expect(memory.uploads).toHaveLength(0);
  });

  it('un usuario de otro tenant no hace que se genere el PDF del SOF ajeno', async () => {
    const memory = memoryStorage();
    const approved = await approvedRequest(W);
    // El job de B apunta al SOF de A: no lo ve (404 → el job termina sin generar).
    const handler = createRenderPdfJobHandler({
      logger,
      deps: (tx) =>
        createGenerateSofPdfDeps(
          tx,
          documentsExtras(
            tx,
            { clock, logger },
            { storage: memory.storage, brandStorage: memory.storage },
          ),
        ),
    });
    await handler({
      id: randomUUID(),
      payload: {
        tenantId: B.world.tenantId,
        userId: B.luis.userId,
        requestId: approved.id,
        version: approved.version,
      },
    });
    expect(await stored(approved.id)).toHaveLength(0);
    expect(memory.uploads).toHaveLength(0);
  });
});

describe('getSofPdf', () => {
  it('con el archivo vigente redirige a la URL firmada de 60 s; tras una corrección, genera al vuelo', async () => {
    const memory = memoryStorage();
    const approved = await approvedRequest(W);
    await runJob(memory, W, approved);

    const first = await download(memory, W.luis, approved.id);
    expect(first).toMatchObject({ kind: 'redirect' });
    expect(first.kind === 'redirect' && first.url).toContain('?t=60');

    const line = approved.lines[0];
    if (!line) throw new Error('sin línea');
    const corrected = await runRequests(carla.ctx, (deps) =>
      correctLine(
        carla.ctx,
        {
          id: approved.id,
          version: approved.version,
          reason: 'Nota',
          change: {
            type: 'update',
            lineId: line.id,
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            equipmentId: null,
            notes: 'Nota nueva',
          },
        },
        deps,
      ),
    );
    expect(corrected.version).toBe(approved.version + 1);

    // El archivo es de la versión anterior: se genera al vuelo (sin marca de agua, ya aprobado).
    const second = await download(memory, W.luis, approved.id);
    expect(second.kind).toBe('inline');
    if (second.kind === 'inline') {
      expect(new TextDecoder().decode(second.body.subarray(0, 5))).toBe(PDF_HEADER);
      expect(second.fileName).toBe(`${approved.number ?? 'SOF-borrador'}.pdf`);
    }
  });

  it('un borrador propio se genera al vuelo y no se guarda', async () => {
    const memory = memoryStorage();
    const draft = await runRequests(W.world.ctx, (deps) =>
      createDraft(W.world.ctx, draftInput(W.world), deps),
    );
    const out = await download(memory, { ctx: W.world.ctx }, draft.id);
    expect(out.kind).toBe('inline');
    expect(await stored(draft.id)).toHaveLength(0);
    expect(memory.uploads).toHaveLength(0);
  });

  it('el SOF de otro tenant es 404', async () => {
    const memory = memoryStorage();
    const approved = await approvedRequest(W);
    await expect(download(memory, B.luis, approved.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

async function storageAvailable(): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return false;
  try {
    const response = await fetch(`${url}/storage/v1/bucket/documents`, {
      headers: { Authorization: `Bearer ${key}`, apikey: key },
    });
    return response.ok;
  } catch {
    return false;
  }
}

const hasStorage = await storageAvailable();

describe.skipIf(!hasStorage)('Supabase Storage (bucket documents)', () => {
  it('sube un PDF con upsert, lo descarga y lo sirve por URL firmada con su nombre', async () => {
    const storage = createSupabaseFileStorage({
      bucket: 'documents',
      limits: STORAGE_BUCKETS.documents.limits,
    });
    const tenantId = randomUUID();
    const key = `request/${randomUUID()}/sof-v1.pdf`;
    const body = new TextEncoder().encode('%PDF-1.4 prueba');

    await storage.upsert({ tenantId, key, body, contentType: 'application/pdf' });
    // Un reintento sobre la misma clave no falla.
    await storage.upsert({ tenantId, key, body, contentType: 'application/pdf' });
    expect(await storage.get({ tenantId, key })).toEqual(body);

    const url = await storage.getSignedUrl({
      tenantId,
      key,
      expiresInSeconds: 60,
      downloadName: 'SOF-0001.pdf',
    });
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('SOF-0001.pdf');

    await storage.remove({ tenantId, key });
    expect(await storage.get({ tenantId, key })).toBeNull();
  });

  it('el bucket es privado: sin firma no se lee', async () => {
    const storage = createSupabaseFileStorage({
      bucket: 'documents',
      limits: STORAGE_BUCKETS.documents.limits,
    });
    const tenantId = randomUUID();
    const key = `request/${randomUUID()}/sof-v1.pdf`;
    await storage.upsert({
      tenantId,
      key,
      body: new TextEncoder().encode('%PDF-1.4'),
      contentType: 'application/pdf',
    });
    const publicUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/documents/${tenantId}/${key}`;
    expect((await fetch(publicUrl)).ok).toBe(false);
    await storage.remove({ tenantId, key });
  });
});
