// E6-H3 · recordDelivery: el evento `delivered` con y sin instancia.
import { makeCtx } from '@tests/support/ctx';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';
import { InMemoryApprovals } from '@tests/support/fakes/in-memory-approvals';
import { describe, expect, it } from 'vitest';

import type { Policy } from '../domain/policy';

import { decideApproval } from './decide-approval-step';
import type { ApprovalEngineDeps, DirectoryMember } from './ports';
import { recordDelivery } from './record-delivery';
import { startApproval } from './start-approval';

const TENANT = '11111111-1111-4111-8111-111111111111';
const REQUESTER = '22222222-2222-4222-8222-222222222222';
const ANA = '33333333-3333-4333-8333-333333333333';
const REQUEST = '66666666-6666-4666-8666-666666666666';
const WAREHOUSE = '88888888-8888-4888-8888-888888888881';
const PRODUCT = '44444444-4444-4444-8444-444444444441';

const members: DirectoryMember[] = [
  { userId: REQUESTER, name: 'Solicitante', roles: ['requester'], canDecide: false },
  { userId: ANA, name: 'Ana', roles: ['warehouse'], canDecide: true },
];

const policy: Policy = {
  id: 'pol-1',
  docType: 'SOF',
  name: 'SOF estándar',
  version: 2,
  hasReservedSteps: false,
  steps: [
    {
      order: 1,
      name: 'Almacén',
      approverType: 'role',
      role: 'warehouse',
      userIds: [],
      rule: 'any',
      condition: {},
    },
  ],
};

function setup() {
  const store = new InMemoryApprovals();
  const deps: ApprovalEngineDeps = {
    policies: { findActiveForStart: () => Promise.resolve(policy) },
    directory: { activeMembers: () => Promise.resolve(members) },
    instances: store,
    events: store,
    clock: new FixedClock(),
    logger: new CapturingLogger(),
  };
  return { store, deps };
}

const as = (userId: string) => makeCtx({ tenantId: TENANT, userId });
const input = {
  requestId: REQUEST,
  warehouseId: WAREHOUSE,
  negativeProductIds: [PRODUCT],
  negativeBalances: { [PRODUCT]: '-1.000' },
};

describe('recordDelivery', () => {
  it('con instancia: el evento delivered lleva la ronda, el almacén y los negativos', async () => {
    const { store, deps } = setup();
    await startApproval(
      as(REQUESTER),
      { requestId: REQUEST, docType: 'SOF', totalAmount: '100.00', requesterId: REQUESTER },
      deps,
    );
    await decideApproval(
      as(ANA),
      { requestId: REQUEST, stepId: store.steps[0]?.id ?? '', kind: 'approve', comment: null },
      deps,
    );

    const result = await recordDelivery(as(ANA), input, deps);

    const event = store.events.at(-1);
    expect(event).toMatchObject({
      type: 'delivered',
      actorUserId: ANA,
      stepId: null,
      comment: null,
      instanceId: store.instances[0]?.id,
      data: {
        round: 1,
        warehouseId: WAREHOUSE,
        negativeProductIds: [PRODUCT],
        negativeBalances: { [PRODUCT]: '-1.000' },
      },
    });
    expect(result.eventId).toBeTruthy();
    // La ronda ya estaba aprobada y sigue igual.
    expect(store.instances[0]?.status).toBe('approved');
  });

  it('sin instancia (aprobado sembrado): el evento queda con instanceId null y sin ronda', async () => {
    const { store, deps } = setup();

    await recordDelivery(as(ANA), { ...input, negativeProductIds: [], negativeBalances: {} }, deps);

    expect(store.instances).toHaveLength(0);
    expect(store.events).toEqual([
      expect.objectContaining({
        type: 'delivered',
        instanceId: null,
        data: { warehouseId: WAREHOUSE, negativeProductIds: [], negativeBalances: {} },
      }),
    ]);
  });
});
