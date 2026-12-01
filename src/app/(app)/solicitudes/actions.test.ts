// E6-H3 · deliverRequestAction es de escritura: en solo lectura (ADR-006) se rechaza con FORBIDDEN
// y no abre la transacción; sin el permiso `requests.deliver`, también. Se usa la acción real con el
// pipeline de pruebas en lugar del de producción.
import { makeCtx } from '@tests/support/ctx';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { fakeCtxResolver } from '@tests/support/fakes/fake-ctx-resolver';
import { FixedClock } from '@tests/support/fakes/fixed-clock';
import { SequentialIdGenerator } from '@tests/support/fakes/sequential-id-generator';
import { headers } from 'next/headers';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DbTransaction } from '@/db';
import type { Ctx } from '@/shared/context';
import { messages } from '@/ui/messages/es-PE';

import type { PipelineDeps } from '../../_lib/pipeline';

import { deliverRequestAction } from './actions';

const state = vi.hoisted(() => ({ current: null as null | (() => unknown) }));

vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('../../_lib/action', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../_lib/action')>();
  return {
    ...original,
    action: (...args: Parameters<ReturnType<typeof original.createAction>>) =>
      original.createAction(() => state.current?.() as PipelineDeps)(...args),
  };
});

const INPUT = { id: '11111111-1111-4111-8111-111111111111', version: 3 };

function setup(ctx: Ctx) {
  const runInTenant = { calls: 0 };
  state.current = () =>
    ({
      resolveCtx: fakeCtxResolver(ctx).resolve,
      runInTenant: <T>(_ctx: Ctx, fn: (tx: DbTransaction) => Promise<T>) => {
        runInTenant.calls += 1;
        return fn({} as DbTransaction);
      },
      clock: new FixedClock(),
      ids: new SequentialIdGenerator(),
      logger: new CapturingLogger(),
    }) satisfies PipelineDeps;
  return { runInTenant };
}

beforeEach(() => {
  vi.mocked(headers).mockResolvedValue(new Headers());
});

describe('deliverRequestAction', () => {
  it('en solo lectura → FORBIDDEN (tenant_read_only) sin abrir la transacción', async () => {
    const { runInTenant } = setup(
      makeCtx({ roles: ['warehouse'], permissions: ['requests.deliver'], readOnly: true }),
    );

    const result = await deliverRequestAction(INPUT);

    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
    expect(!result.ok && result.error.message).toBe(messages.errors.reasons.tenant_read_only());
    expect(runInTenant.calls).toBe(0);
  });

  it('sin el permiso requests.deliver → FORBIDDEN sin abrir la transacción', async () => {
    const { runInTenant } = setup(makeCtx({ permissions: ['requests.create'] }));

    const result = await deliverRequestAction(INPUT);

    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
    expect(runInTenant.calls).toBe(0);
  });
});
