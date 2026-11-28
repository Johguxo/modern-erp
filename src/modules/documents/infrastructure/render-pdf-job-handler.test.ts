// E5-H1 · Consumidor de `documents.render-pdf`: ignora lo que reintentar no arregla (payload
// inválido, usuario sin acceso, cualquier DomainError) y relanza los errores técnicos para que la
// cola reintente. La base y el caso de uso se simulan: se prueba solo el pegamento.
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  withTenant: vi.fn(),
  resolveJobCtx: vi.fn(),
  generateSofPdf: vi.fn(),
}));

vi.mock('@/db', () => ({
  withTenant: mocks.withTenant,
  pgErrorCode: (error: unknown) =>
    typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined,
}));
vi.mock('@/modules/identity', () => ({
  createSessionServices: () => ({}),
  resolveJobCtx: mocks.resolveJobCtx,
}));
vi.mock('../application/generate-sof-pdf', () => ({ generateSofPdf: mocks.generateSofPdf }));

import { ForbiddenError, NotFoundError } from '@/shared/errors';

import { createRenderPdfJobHandler } from './render-pdf-job-handler';

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const REQUEST = '33333333-3333-4333-8333-333333333333';
const VALID = { tenantId: TENANT, userId: USER, requestId: REQUEST, version: 2 };
const QUEUE_JOB = (payload: Record<string, unknown>) => ({
  id: 'queue-1',
  payload: payload as { tenantId: string | null },
});

function build(logger = new CapturingLogger()) {
  return {
    logger,
    handler: createRenderPdfJobHandler({ logger, deps: () => ({}) as never }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.withTenant.mockImplementation((_scope: unknown, fn: (tx: unknown) => unknown) => fn({}));
  mocks.resolveJobCtx.mockResolvedValue({ tenantId: TENANT, userId: USER });
  mocks.generateSofPdf.mockResolvedValue({ status: 'generated', version: 2, sizeBytes: 10 });
});

describe('createRenderPdfJobHandler', () => {
  it('un payload inválido se descarta sin tocar la base', async () => {
    const { handler, logger } = build();

    await expect(handler(QUEUE_JOB({ tenantId: 'no-uuid' }))).resolves.toBeUndefined();

    expect(mocks.resolveJobCtx).not.toHaveBeenCalled();
    expect(mocks.withTenant).not.toHaveBeenCalled();
    expect(logger.entries.map((e) => e.level)).toEqual(['error']);
  });

  it('con contexto nulo se ignora y se registra como error', async () => {
    mocks.resolveJobCtx.mockResolvedValue(null);
    const { handler, logger } = build();

    await expect(handler(QUEUE_JOB(VALID))).resolves.toBeUndefined();

    expect(mocks.withTenant).not.toHaveBeenCalled();
    expect(logger.entries.map((e) => e.level)).toEqual(['error']);
  });

  it('genera el PDF con UN withTenant del tenant y el usuario del job', async () => {
    const { handler, logger } = build();

    await handler(QUEUE_JOB(VALID));

    expect(mocks.withTenant).toHaveBeenCalledTimes(1);
    expect(mocks.generateSofPdf).toHaveBeenCalledWith(
      expect.anything(),
      { requestId: REQUEST },
      expect.anything(),
    );
    expect(logger.entries.map((e) => e.level)).toEqual(['info']);
  });

  it('si la versión generada no es la del payload, lo registra', async () => {
    mocks.generateSofPdf.mockResolvedValue({ status: 'exists', version: 3 });
    const { handler, logger } = build();

    await handler(QUEUE_JOB(VALID));

    expect(logger.entries.find((e) => e.fields.payloadVersion === 2)?.fields).toEqual({
      payloadVersion: 2,
      generatedVersion: 3,
    });
  });

  it.each([
    ['NotFoundError', new NotFoundError('Request')],
    ['otro DomainError', new ForbiddenError()],
  ])('%s termina bien y se registra como warn con su code', async (_name, error) => {
    mocks.generateSofPdf.mockRejectedValue(error);
    const { handler, logger } = build();

    await expect(handler(QUEUE_JOB(VALID))).resolves.toBeUndefined();

    const entry = logger.entries.at(-1);
    expect(entry?.level).toBe('warn');
    expect(entry?.fields).toEqual({ code: error.code });
  });

  it('un error técnico se registra y se relanza para que la cola reintente', async () => {
    const boom = Object.assign(new Error('storage down'), { code: '08006' });
    mocks.generateSofPdf.mockRejectedValue(boom);
    const { handler, logger } = build();

    await expect(handler(QUEUE_JOB(VALID))).rejects.toBe(boom);

    expect(logger.entries.at(-1)?.level).toBe('error');
  });
});
