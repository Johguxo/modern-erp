// E5-H3 · Consumidor de `approvals.reminders`: un withSystemTenant por tenant, notify después del
// commit, tenants de solo lectura omitidos, un fallo no detiene al resto y nunca relanza. La base y
// el caso de uso se simulan: se prueba solo el pegamento.
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  withSystemTenant: vi.fn(),
  recordDueReminders: vi.fn(),
}));

vi.mock('@/db/system', () => ({ withSystemTenant: mocks.withSystemTenant }));
vi.mock('@/db', () => ({
  pgErrorCode: (error: unknown) =>
    typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined,
}));
vi.mock('../application/record-due-reminders', () => ({
  recordDueReminders: mocks.recordDueReminders,
}));

import { createRemindersJobHandler } from './reminders-job-handler';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const TENANT_C = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-03-02T10:00:00.000Z');

const reminder = (eventId: string) => ({
  eventId,
  requestId: `req-${eventId}`,
  recipientIds: ['u1'],
});
const QUEUE_JOB = (payload: Record<string, unknown> = { tenantId: null }) => ({
  id: 'queue-1',
  payload: payload as { tenantId: string | null },
});

function build(
  options: {
    tenants?: string[];
    readOnly?: string[];
    listError?: Error;
    notify?: (tenantId: string, r: { eventId: string }) => Promise<void>;
  } = {},
) {
  const logger = new CapturingLogger();
  const order: string[] = [];
  const listTenants = vi.fn((olderThan: Date) => {
    void olderThan;
    return options.listError
      ? Promise.reject(options.listError)
      : Promise.resolve(options.tenants ?? [TENANT_A]);
  });
  const notify = vi.fn((tenantId: string, r: { eventId: string }) => {
    order.push(`notify:${tenantId}:${r.eventId}`);
    return options.notify ? options.notify(tenantId, r) : Promise.resolve();
  });
  const handler = createRemindersJobHandler({
    logger,
    clock: new FixedClock(NOW),
    defaultHours: 24,
    listTenants,
    isReadOnly: (tenantId) => Promise.resolve(options.readOnly?.includes(tenantId) ?? false),
    deps: () => ({}) as never,
    notify,
  });
  return { handler, logger, listTenants, notify, order };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.withSystemTenant.mockImplementation((_scope: unknown, fn: (tx: unknown) => unknown) =>
    fn({}),
  );
  mocks.recordDueReminders.mockResolvedValue({ reminders: [reminder('e1')], withoutRecipients: 0 });
});

describe('createRemindersJobHandler', () => {
  it('un payload inválido se descarta sin listar tenants', async () => {
    const { handler, listTenants, logger } = build();

    await expect(handler(QUEUE_JOB({ tenantId: TENANT_A }))).resolves.toBeUndefined();

    expect(listTenants).not.toHaveBeenCalled();
    expect(logger.entries.map((e) => e.level)).toEqual(['error']);
  });

  it('lista los tenants con vencidos desde una hora antes de ahora', async () => {
    const { handler, listTenants } = build();

    await handler(QUEUE_JOB());

    expect(listTenants).toHaveBeenCalledWith(new Date('2026-03-02T09:00:00.000Z'));
  });

  it('procesa cada tenant con su withSystemTenant y encola el correo después del commit', async () => {
    const { handler, notify, order } = build({ tenants: [TENANT_A, TENANT_B] });
    mocks.recordDueReminders.mockImplementation((ctx: { tenantId: string }) => {
      order.push(`record:${ctx.tenantId}`);
      return Promise.resolve({ reminders: [reminder('e1')], withoutRecipients: 0 });
    });
    mocks.withSystemTenant.mockImplementation(
      async (scope: { tenantId: string }, fn: (tx: unknown) => Promise<unknown>) => {
        const result = await fn({});
        order.push(`commit:${scope.tenantId}`);
        return result;
      },
    );

    await handler(QUEUE_JOB());

    expect(mocks.withSystemTenant).toHaveBeenCalledTimes(2);
    expect(mocks.withSystemTenant).toHaveBeenNthCalledWith(
      1,
      { tenantId: TENANT_A, requestId: 'queue-1' },
      expect.anything(),
    );
    expect(order).toEqual([
      `record:${TENANT_A}`,
      `commit:${TENANT_A}`,
      `notify:${TENANT_A}:e1`,
      `record:${TENANT_B}`,
      `commit:${TENANT_B}`,
      `notify:${TENANT_B}:e1`,
    ]);
    expect(notify).toHaveBeenCalledWith(TENANT_A, reminder('e1'));
  });

  it('omite los tenants en solo lectura', async () => {
    const { handler, logger } = build({
      tenants: [TENANT_A, TENANT_B],
      readOnly: [TENANT_A],
    });

    await handler(QUEUE_JOB());

    expect(mocks.withSystemTenant).toHaveBeenCalledTimes(1);
    expect(mocks.withSystemTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT_B }),
      expect.anything(),
    );
    expect(logger.entries.at(-1)?.fields).toMatchObject({ tenants: 2, readOnly: 1, failed: 0 });
  });

  it('si un tenant falla, lo registra, no encola sus correos y sigue con el siguiente', async () => {
    const { handler, logger, notify } = build({ tenants: [TENANT_A, TENANT_B, TENANT_C] });
    mocks.recordDueReminders.mockImplementation((ctx: { tenantId: string }) =>
      ctx.tenantId === TENANT_B
        ? Promise.reject(Object.assign(new Error('db down'), { code: '08006' }))
        : Promise.resolve({ reminders: [reminder('e1')], withoutRecipients: 1 }),
    );

    await expect(handler(QUEUE_JOB())).resolves.toBeUndefined();

    expect(notify.mock.calls.map(([tenantId]) => tenantId)).toEqual([TENANT_A, TENANT_C]);
    const failure = logger.entries.find((e) => e.level === 'error');
    expect(failure?.fields).toMatchObject({ tenantId: TENANT_B, pgCode: '08006' });
    expect(logger.entries.at(-1)).toMatchObject({
      level: 'info',
      message: 'reminders job finished',
      fields: { tenants: 3, failed: 1, reminders: 2, noRecipients: 2 },
    });
  });

  it('si notify lanza, no relanza y sigue con el siguiente tenant', async () => {
    const { handler, notify } = build({
      tenants: [TENANT_A, TENANT_B],
      notify: (tenantId) =>
        tenantId === TENANT_A ? Promise.reject(new Error('queue down')) : Promise.resolve(),
    });

    await expect(handler(QUEUE_JOB())).resolves.toBeUndefined();

    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('si no puede listar los tenants, lo registra y termina sin relanzar', async () => {
    const { handler, logger } = build({ listError: new Error('db down') });

    await expect(handler(QUEUE_JOB())).resolves.toBeUndefined();

    expect(mocks.withSystemTenant).not.toHaveBeenCalled();
    expect(logger.entries.map((e) => e.level)).toEqual(['error']);
  });
});
