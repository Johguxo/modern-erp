// E6-H3 · deliverRequest con repositorio y puertos en memoria (la base se prueba en integración).
import { makeCtx } from '@tests/support/ctx';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';
import { describe, expect, it } from 'vitest';

import type { AuditLog } from '@/modules/identity';
import type { Ctx } from '@/shared/context';
import { ConflictError, ForbiddenError, NotFoundError } from '@/shared/errors';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';

import type { Request, RequestLine } from '../domain/request';
import type { RequestStatus } from '../domain/request-state-machine';

import { deliverRequest } from './deliver-request';
import type { DeliverDeps, RequestRepository, StockRecorder } from './ports';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const REQ = '00000000-0000-4000-8000-000000000001';
const WAREHOUSE = '88888888-8888-4888-8888-888888888881';
const P1 = '44444444-4444-4444-8444-444444444441';
const P2 = '44444444-4444-4444-8444-444444444442';
const NOW = new Date('2026-11-26T15:00:00.000Z');

const DELIVERER = makeCtx({
  userId: OTHER_ID,
  permissions: ['requests.deliver', 'requests.read_all'],
});
const NOBODY = makeCtx({ userId: OTHER_ID, permissions: ['requests.read_all'] });
const STRANGER = makeCtx({ userId: OTHER_ID, permissions: ['requests.deliver'] });

const request = (status: RequestStatus, overrides: Partial<Request> = {}): Request => ({
  id: REQ,
  tenantId: TENANT,
  docType: 'SOF',
  number: 'SOF-0143',
  status,
  requesterId: OWNER_ID,
  costCenterId: null,
  warehouseId: WAREHOUSE,
  equipmentId: null,
  reason: 'Mantenimiento',
  currency: 'PEN',
  totalAmount: '10.00',
  submittedAt: NOW,
  approvedAt: NOW,
  deliveredAt: null,
  closedAt: null,
  closedBy: null,
  closeComment: null,
  version: 4,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const line = (
  n: number,
  productId: string,
  quantity: string,
  status: RequestLine['status'] = 'active',
): RequestLine => ({
  id: `00000000-0000-4000-8000-00000000010${n}`,
  lineNo: n,
  productId,
  productCode: `P-${n}`,
  description: `Producto ${n}`,
  unit: 'UND',
  equipmentId: null,
  quantity,
  unitPrice: '1.0000',
  subtotal: '1.00',
  notes: null,
  status,
  revision: 1,
  needsReconfirmation: false,
});

const LINES = [line(1, P1, '2.000'), line(2, P2, '1.500'), line(3, P1, '9.000', 'removed')];

interface Options {
  readonly assigned?: boolean;
  readonly lines?: readonly RequestLine[];
  readonly negativeProductIds?: readonly string[];
  readonly replayed?: boolean;
  readonly failStock?: boolean;
  readonly failLog?: boolean;
}

function setup(initial: Request, options: Options = {}) {
  let current = initial;
  const calls: string[] = [];
  const updates: unknown[] = [];
  const audit: Parameters<AuditLog['record']>[0][] = [];
  const stockCalls: Parameters<StockRecorder['deliver']>[1][] = [];
  const logged: Parameters<DeliverDeps['deliveryLog']['recordDelivered']>[1][] = [];
  const scheduled: { requestId: string; version: number }[] = [];
  const notified: unknown[] = [];
  const logger = new CapturingLogger();
  const requests = {
    lockById: (tenantId: string, id: string) =>
      Promise.resolve(
        current.tenantId === tenantId && current.id === id
          ? { request: current, lines: options.lines ?? LINES }
          : null,
      ),
    updateHeader: (_t: string, _id: string, version: number, patch: object) => {
      calls.push('updateHeader');
      if (version !== current.version) return Promise.reject(new Error('stale in fake'));
      updates.push(patch);
      current = { ...current, ...patch, version: version + 1 };
      return Promise.resolve(current);
    },
  } as unknown as RequestRepository;
  const negativeProductIds = options.negativeProductIds ?? [];
  const deps: DeliverDeps & { notifier: unknown } = {
    requests,
    assignments: {
      assignedRequestIds: () => Promise.resolve([]),
      isAssigned: () => Promise.resolve(options.assigned ?? false),
      pendingRequestIds: () => Promise.resolve([]),
      pendingStepId: () => Promise.resolve(null),
    },
    stock: {
      levels: () => Promise.resolve([]),
      deliver: (_ctx, input) => {
        calls.push('stock.deliver');
        if (options.failStock) return Promise.reject(new Error('stock down'));
        stockCalls.push(input);
        return Promise.resolve({
          negativeProductIds,
          negativeBalances: Object.fromEntries(negativeProductIds.map((id) => [id, '-1.000'])),
          replayed: options.replayed ?? false,
        });
      },
    },
    deliveryLog: {
      recordDelivered: (_ctx, input) => {
        calls.push('recordDelivered');
        if (options.failLog) return Promise.reject(new Error('engine down'));
        logged.push(input);
        return Promise.resolve({ eventId: 'event-1' });
      },
    },
    pdf: {
      schedule: (_ctx, input) => {
        calls.push('pdf.schedule');
        scheduled.push(input);
      },
    },
    // La entrega no usa `notifier`: si lo llamara, quedaría registrado aquí.
    notifier: { notify: (...args: unknown[]) => notified.push(args) },
    audit: {
      record: (entry) => {
        calls.push('audit');
        audit.push(entry);
        return Promise.resolve();
      },
    },
    client: UNKNOWN_CLIENT,
    clock: new FixedClock(NOW),
    logger,
  };
  return { deps, calls, updates, audit, stockCalls, logged, scheduled, notified, logger };
}

const input = (overrides: Partial<{ version: number }> = {}) => ({
  id: REQ,
  version: 4,
  ...overrides,
});

describe('deliverRequest', () => {
  it('camino feliz: una llamada con las líneas activas, estado, evento, PDF y auditoría', async () => {
    const s = setup(request('approved'), { negativeProductIds: [P2] });

    const view = await deliverRequest(DELIVERER, input(), s.deps);

    expect(view).toMatchObject({
      status: 'delivered',
      deliveredAt: NOW.toISOString(),
      version: 5,
      negativeProductIds: [P2],
    });
    expect(s.stockCalls).toEqual([
      {
        requestId: REQ,
        requestNumber: 'SOF-0143',
        warehouseId: WAREHOUSE,
        lines: [
          { lineId: LINES[0]?.id, productId: P1, quantity: '2.000' },
          { lineId: LINES[1]?.id, productId: P2, quantity: '1.500' },
        ],
      },
    ]);
    expect(s.updates).toEqual([{ status: 'delivered', deliveredAt: NOW }]);
    expect(s.logged).toEqual([
      {
        requestId: REQ,
        warehouseId: WAREHOUSE,
        negativeProductIds: [P2],
        negativeBalances: { [P2]: '-1.000' },
      },
    ]);
    expect(s.scheduled).toEqual([{ requestId: REQ, version: 5 }]);
    expect(s.audit).toEqual([
      expect.objectContaining({
        action: 'request.delivered',
        entityType: 'request',
        entityId: REQ,
        data: {
          number: 'SOF-0143',
          fromStatus: 'approved',
          warehouseId: WAREHOUSE,
          lineCount: 2,
          negativeProductIds: [P2],
        },
      }),
    ]);
  });

  it('el orden es stock, estado, evento, PDF y auditoría, y no usa el notifier', async () => {
    const s = setup(request('approved'));
    await deliverRequest(DELIVERER, input(), s.deps);
    expect(s.calls).toEqual([
      'stock.deliver',
      'updateHeader',
      'recordDelivered',
      'pdf.schedule',
      'audit',
    ]);
    expect(s.notified).toEqual([]);
  });

  it('sin permiso requests.deliver: Forbidden y no toca nada', async () => {
    const s = setup(request('approved'));
    await expect(deliverRequest(NOBODY, input(), s.deps)).rejects.toThrow(ForbiddenError);
    expect(s.calls).toEqual([]);
  });

  it('un SOF ajeno e invisible: 404', async () => {
    const s = setup(request('approved'));
    await expect(deliverRequest(STRANGER, input(), s.deps)).rejects.toThrow(NotFoundError);
    expect(s.calls).toEqual([]);
  });

  it('un ctx de otro tenant no encuentra el documento', async () => {
    const s = setup(request('approved'));
    const foreign: Ctx = { ...DELIVERER, tenantId: '99999999-9999-4999-8999-999999999999' };
    await expect(deliverRequest(foreign, input(), s.deps)).rejects.toThrow(NotFoundError);
  });

  it.each([
    'draft',
    'in_approval',
    'changes_requested',
    'delivered',
    'rejected',
    'cancelled',
  ] as const)('desde %s: InvalidTransition y no toca nada', async (status) => {
    const s = setup(request(status));
    await expect(deliverRequest(DELIVERER, input(), s.deps)).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    expect(s.calls).toEqual([]);
  });

  it('la versión vieja lanza stale_version antes de mover stock', async () => {
    const s = setup(request('approved'));
    await expect(deliverRequest(DELIVERER, input({ version: 3 }), s.deps)).rejects.toMatchObject({
      constructor: ConflictError,
      reason: 'stale_version',
    });
    expect(s.calls).toEqual([]);
  });

  it('sin líneas activas: Validation no_active_lines y no toca nada', async () => {
    const s = setup(request('approved'), { lines: [line(1, P1, '1.000', 'removed')] });
    await expect(deliverRequest(DELIVERER, input(), s.deps)).rejects.toMatchObject({
      code: 'VALIDATION',
      reason: 'no_active_lines',
    });
    expect(s.calls).toEqual([]);
  });

  it('si el stock ya estaba registrado (replayed) avisa y sigue', async () => {
    const s = setup(request('approved'), { replayed: true });
    const view = await deliverRequest(DELIVERER, input(), s.deps);
    expect(view.status).toBe('delivered');
    expect(s.logger.entries).toEqual([expect.objectContaining({ level: 'warn' })]);
  });

  it('si falla el stock no sigue: sin estado, PDF ni auditoría', async () => {
    const s = setup(request('approved'), { failStock: true });
    await expect(deliverRequest(DELIVERER, input(), s.deps)).rejects.toThrow('stock down');
    expect(s.calls).toEqual(['stock.deliver']);
    expect(s.scheduled).toEqual([]);
    expect(s.audit).toEqual([]);
  });

  it('si falla el evento no programa el PDF ni audita', async () => {
    const s = setup(request('approved'), { failLog: true });
    await expect(deliverRequest(DELIVERER, input(), s.deps)).rejects.toThrow('engine down');
    expect(s.calls).toEqual(['stock.deliver', 'updateHeader', 'recordDelivered']);
    expect(s.scheduled).toEqual([]);
    expect(s.audit).toEqual([]);
  });
});
