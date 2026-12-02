// E5-H2 · Consumidor de `notifications.send-email`: ignora lo que reintentar no arregla (payload
// inválido, usuario sin acceso, DomainError, envío rechazado) y relanza los errores técnicos para
// que la cola reintente. La base y el caso de uso se simulan: se prueba solo el pegamento.
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  withTenant: vi.fn(),
  resolveJobCtx: vi.fn(),
  sendRequestNotifications: vi.fn(),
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
vi.mock('../application/send-request-notifications', () => ({
  sendRequestNotifications: mocks.sendRequestNotifications,
}));

import { ForbiddenError, NotFoundError } from '@/shared/errors';
import { MailSendError } from '@/shared/ports/mailer';

import { createSendNotificationsJobHandler } from './send-notifications-job-handler';

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const REQUEST = '33333333-3333-4333-8333-333333333333';
const EVENT = '44444444-4444-4444-8444-444444444444';
const VALID = { tenantId: TENANT, userId: USER, requestId: REQUEST, eventIds: [EVENT] };
const QUEUE_JOB = (payload: Record<string, unknown>) => ({
  id: 'queue-1',
  payload: payload as { tenantId: string | null },
});

function build(logger = new CapturingLogger()) {
  return {
    logger,
    handler: createSendNotificationsJobHandler({ logger, deps: () => ({}) as never }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.withTenant.mockImplementation((_scope: unknown, fn: (tx: unknown) => unknown) => fn({}));
  mocks.resolveJobCtx.mockResolvedValue({ tenantId: TENANT, userId: USER });
  mocks.sendRequestNotifications.mockResolvedValue({ sent: 2, skipped: 0 });
});

describe('createSendNotificationsJobHandler', () => {
  it.each([
    ['sin eventIds', { ...VALID, eventIds: [] }],
    ['un tenantId que no es uuid', { ...VALID, tenantId: 'no-uuid' }],
  ])('un payload inválido (%s) se descarta sin tocar la base', async (_name, payload) => {
    const { handler, logger } = build();

    await expect(handler(QUEUE_JOB(payload))).resolves.toBeUndefined();

    expect(mocks.resolveJobCtx).not.toHaveBeenCalled();
    expect(mocks.withTenant).not.toHaveBeenCalled();
    expect(logger.entries.map((e) => e.level)).toEqual(['error']);
  });

  it('con contexto nulo se ignora y se registra como aviso', async () => {
    mocks.resolveJobCtx.mockResolvedValue(null);
    const { handler, logger } = build();

    await expect(handler(QUEUE_JOB(VALID))).resolves.toBeUndefined();

    expect(mocks.withTenant).not.toHaveBeenCalled();
    expect(logger.entries.map((e) => e.level)).toEqual(['warn']);
  });

  it('envía con UN withTenant del tenant y solo ids del payload', async () => {
    const { handler, logger } = build();

    await handler(QUEUE_JOB(VALID));

    expect(mocks.withTenant).toHaveBeenCalledTimes(1);
    expect(mocks.sendRequestNotifications).toHaveBeenCalledWith(
      expect.anything(),
      { requestId: REQUEST, eventIds: [EVENT] },
      expect.anything(),
    );
    expect(logger.entries.map((e) => e.level)).toEqual(['info']);
  });

  it.each([
    ['NotFoundError', new NotFoundError()],
    ['otro DomainError', new ForbiddenError()],
  ])('%s termina bien y se registra como warn con su code', async (_name, error) => {
    mocks.sendRequestNotifications.mockRejectedValue(error);
    const { handler, logger } = build();

    await expect(handler(QUEUE_JOB(VALID))).resolves.toBeUndefined();

    const entry = logger.entries.at(-1);
    expect(entry?.level).toBe('warn');
    expect(entry?.fields).toEqual({ code: error.code });
  });

  it('un MailSendError no reintentable termina bien', async () => {
    mocks.sendRequestNotifications.mockRejectedValue(
      new MailSendError('invalid', { statusCode: 422 }),
    );
    const { handler, logger } = build();

    await expect(handler(QUEUE_JOB(VALID))).resolves.toBeUndefined();

    expect(logger.entries.at(-1)?.level).toBe('warn');
  });

  it.each([
    ['MailSendError reintentable (429)', new MailSendError('rate', { statusCode: 429 })],
    ['MailSendError reintentable (red)', new MailSendError('network')],
    ['error de la base', Object.assign(new Error('db down'), { code: '08006' })],
  ])('%s se registra como aviso y se relanza para que la cola reintente', async (_name, boom) => {
    mocks.sendRequestNotifications.mockRejectedValue(boom);
    const { handler, logger } = build();

    await expect(handler(QUEUE_JOB(VALID))).rejects.toBe(boom);

    expect(logger.entries.at(-1)?.level).toBe('warn');
  });
});
