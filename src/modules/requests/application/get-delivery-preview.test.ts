// E6-H3 · getDeliveryPreview con repositorio y saldos en memoria.
import { makeCtx } from '@tests/support/ctx';
import { describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError } from '@/shared/errors';

import type { Request, RequestLine } from '../domain/request';
import type { RequestStatus } from '../domain/request-state-machine';

import { getDeliveryPreview } from './get-delivery-preview';
import type { DeliveryPreviewDeps, RequestRepository } from './ports';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const REQ = '00000000-0000-4000-8000-000000000001';
const WAREHOUSE = '88888888-8888-4888-8888-888888888881';
const P1 = '44444444-4444-4444-8444-444444444441';
const P2 = '44444444-4444-4444-8444-444444444442';
const P3 = '44444444-4444-4444-8444-444444444443';
const NOW = new Date('2026-11-26T15:00:00.000Z');

const DELIVERER = makeCtx({
  userId: OTHER_ID,
  permissions: ['requests.deliver', 'requests.read_all'],
});
const NOBODY = makeCtx({ userId: OTHER_ID, permissions: ['requests.read_all'] });
const STRANGER = makeCtx({
  userId: OTHER_ID,
  permissions: ['requests.deliver', 'requests.create'],
});

const request = (status: RequestStatus): Request => ({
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

function setup(status: RequestStatus, lines: RequestLine[]) {
  const levelCalls: { warehouseId: string; productIds: readonly string[] }[] = [];
  const deps: DeliveryPreviewDeps = {
    requests: {
      find: (tenantId: string, id: string) =>
        Promise.resolve(
          tenantId === TENANT && id === REQ ? { request: request(status), lines } : null,
        ),
    } as unknown as RequestRepository,
    assignments: {
      assignedRequestIds: () => Promise.resolve([]),
      isAssigned: () => Promise.resolve(false),
      pendingRequestIds: () => Promise.resolve([]),
      pendingStepId: () => Promise.resolve(null),
    },
    stock: {
      levels: (_ctx, input) => {
        levelCalls.push(input);
        return Promise.resolve([
          { productId: P1, quantity: '10.000' },
          { productId: P2, quantity: '1.000' },
        ]);
      },
    },
  };
  return { deps, levelCalls };
}

describe('getDeliveryPreview', () => {
  it('proyecta el saldo de cada producto: bien, negativo y sin fila de saldo', async () => {
    const s = setup('approved', [
      line(1, P1, '4.000'),
      line(2, P2, '3.000'),
      line(3, P3, '2.000'),
      line(4, P1, '99.000', 'removed'),
    ]);

    const preview = await getDeliveryPreview(DELIVERER, { id: REQ }, s.deps);

    expect(preview).toMatchObject({ version: 4, warehouseId: WAREHOUSE, negativeCount: 2 });
    expect(
      preview.items.map((item) => [item.productId, item.current, item.after, item.negative]),
    ).toEqual([
      [P1, '10.000', '6.000', false],
      [P2, '1.000', '-2.000', true],
      [P3, null, '-2.000', true],
    ]);
    expect(preview.items[0]).toMatchObject({ productCode: 'P-1', unit: 'UND', requested: '4.000' });
    // Una sola consulta de saldos, en el almacén del documento y sin las líneas quitadas.
    expect(s.levelCalls).toEqual([{ warehouseId: WAREHOUSE, productIds: [P1, P2, P3] }]);
  });

  it('sin permiso requests.deliver: Forbidden', async () => {
    const s = setup('approved', [line(1, P1, '1.000')]);
    await expect(getDeliveryPreview(NOBODY, { id: REQ }, s.deps)).rejects.toThrow(ForbiddenError);
    expect(s.levelCalls).toEqual([]);
  });

  it('un SOF que el usuario no ve: 404', async () => {
    const s = setup('approved', [line(1, P1, '1.000')]);
    await expect(getDeliveryPreview(STRANGER, { id: REQ }, s.deps)).rejects.toThrow(NotFoundError);
  });

  it.each(['draft', 'in_approval', 'rejected', 'delivered', 'cancelled'] as const)(
    'desde %s: InvalidTransition',
    async (status) => {
      const s = setup(status, [line(1, P1, '1.000')]);
      await expect(getDeliveryPreview(DELIVERER, { id: REQ }, s.deps)).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
      });
    },
  );

  it('sin líneas activas: Validation no_active_lines', async () => {
    const s = setup('approved', [line(1, P1, '1.000', 'removed')]);
    await expect(getDeliveryPreview(DELIVERER, { id: REQ }, s.deps)).rejects.toMatchObject({
      reason: 'no_active_lines',
    });
  });
});
