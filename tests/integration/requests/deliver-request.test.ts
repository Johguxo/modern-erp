// E6-H3 · Registrar la entrega contra la base real: saldos, movimientos por línea activa, estado,
// versión, evento y auditoría; negativos permitidos (también sin fila de saldo); el libro suma el
// saldo; aislamiento entre dos tenants (A y B); dos entregas en paralelo; idempotencia del
// StockRecorder; sin deadlock con lotes cruzados y rollback si falla el evento.
import { createStockRecorder } from '@/composition/requests';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { approvalEvents, auditEvents, requestLines, requests, stockMovements } from '@/db/schema';
import { withTenant } from '@/db/with-tenant';
import { recordMovement } from '@/modules/inventory';
import { recordMovementContract } from '@/modules/inventory/contracts';
import {
  createDeliveryPreviewDeps,
  createRequestsDeps,
  deliverRequest,
  getDeliveryPreview,
  type ApprovalDeliveryLog,
} from '@/modules/requests';
import { requestsExtras } from '@/app/_lib/requests';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';

import { createIdentityFixtures } from '../helpers/identity-fixtures';
import {
  countMovements,
  inventoryCtx,
  readLevel,
  runInventory,
  sumMovements,
} from '../helpers/inventory-fixtures';
import {
  addMember,
  insertRequest,
  runRequests,
  seedRequestsWorld,
  testShared,
  type Member,
  type RequestsWorld,
} from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
let A: RequestsWorld;
let B: RequestsWorld;
let deliverer: Member;
let bDeliverer: Member;
let requester: Member;

beforeAll(async () => {
  A = await seedRequestsWorld(fx);
  B = await seedRequestsWorld(fx);
  deliverer = await addMember(fx, A, {
    fullName: 'Almacenero Alfa',
    permissions: ['requests.deliver', 'requests.read_all'],
  });
  bDeliverer = await addMember(fx, B, {
    fullName: 'Almacenero Beta',
    permissions: ['requests.deliver', 'requests.read_all'],
  });
  requester = await addMember(fx, A, { fullName: 'Solicitante Alfa' });
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

interface LineSeed {
  readonly productId: string;
  readonly quantity: string;
  readonly status?: 'active' | 'removed';
}

/** Un SOF aprobado (con número) con sus líneas, sin pasar por el flujo de aprobación. */
async function seedApproved(
  world: RequestsWorld,
  lines: LineSeed[],
): Promise<{ id: string; version: number; lineIds: string[] }> {
  const id = await insertRequest(world, {
    status: 'approved',
    approvedAt: new Date('2026-11-21T12:00:00.000Z'),
  });
  const rows = await getDbAdmin()
    .insert(requestLines)
    .values(
      lines.map((line, index) => ({
        tenantId: world.tenantId,
        requestId: id,
        lineNo: index + 1,
        productId: line.productId,
        productCodeSnapshot: `COD-${index + 1}`,
        descriptionSnapshot: `Producto ${index + 1}`,
        unitSnapshot: 'UND',
        quantity: line.quantity,
        unitPrice: '1.0000',
        subtotal: '1.00',
        status: line.status ?? 'active',
      })),
    )
    .returning({ id: requestLines.id, lineNo: requestLines.lineNo });
  return {
    id,
    version: 1,
    lineIds: rows.sort((a, b) => a.lineNo - b.lineNo).map((row) => row.id),
  };
}

async function seedStock(world: RequestsWorld, levels: Record<string, string>) {
  const ctx = inventoryCtx(world);
  await runInventory(ctx, (deps) =>
    recordMovement(
      ctx,
      recordMovementContract.inputSchema.parse({
        items: Object.entries(levels).map(([productId, quantity]) => ({
          type: 'initial',
          productId,
          quantity,
        })),
      }),
      deps,
    ),
  );
}

const deliver = (
  member: Member,
  input: { id: string; version: number },
  extras: Parameters<typeof runRequests>[2] = {},
) => runRequests(member.ctx, (deps) => deliverRequest(member.ctx, input, deps), extras);

const rowOf = async (id: string) => {
  const [row] = await getDbAdmin().select().from(requests).where(eq(requests.id, id));
  return row;
};

const movementsOf = (id: string) =>
  getDbAdmin()
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.requestId, id))
    .orderBy(asc(stockMovements.createdAt), asc(stockMovements.id));

const eventsOf = (id: string) =>
  getDbAdmin()
    .select()
    .from(approvalEvents)
    .where(and(eq(approvalEvents.requestId, id), eq(approvalEvents.type, 'delivered')));

const auditsOf = (id: string) =>
  getDbAdmin()
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.entityId, id), eq(auditEvents.action, 'request.delivered')));

describe('camino feliz', () => {
  it('saca el stock de las líneas activas y deja estado, versión, evento, PDF y auditoría', async () => {
    const { filter, bolt } = A.productIds;
    await seedStock(A, { [filter]: '10', [bolt]: '5' });
    const sof = await seedApproved(A, [
      { productId: filter, quantity: '4.000' },
      { productId: bolt, quantity: '2.500' },
      { productId: filter, quantity: '100.000', status: 'removed' },
    ]);
    const scheduled: { requestId: string; version: number }[] = [];

    const view = await deliver(deliverer, sof, {
      pdf: { schedule: (_ctx, input) => void scheduled.push(input) },
    });

    expect(view).toMatchObject({ status: 'delivered', version: 2, negativeProductIds: [] });
    expect(view.deliveredAt).not.toBeNull();
    const row = await rowOf(sof.id);
    expect(row).toMatchObject({ status: 'delivered', version: 2 });
    expect(row?.deliveredAt).not.toBeNull();
    expect(await readLevel(A, filter)).toBe('6.000');
    expect(await readLevel(A, bolt)).toBe('2.500');

    const movements = await movementsOf(sof.id);
    expect(movements).toHaveLength(2);
    expect(movements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'delivery_out',
          productId: filter,
          quantity: '-4.000',
          requestLineId: sof.lineIds[0],
          idempotencyKey: `deliver:${sof.lineIds[0]}`,
          note: row?.number,
          actorUserId: deliverer.userId,
          warehouseId: A.warehouseId,
        }),
        expect.objectContaining({
          productId: bolt,
          quantity: '-2.500',
          idempotencyKey: `deliver:${sof.lineIds[1]}`,
        }),
      ]),
    );
    // El libro suma el saldo.
    expect(await sumMovements(A, filter)).toBe('6.000');
    expect(await sumMovements(A, bolt)).toBe('2.500');

    const events = await eventsOf(sof.id);
    expect(events).toEqual([
      expect.objectContaining({
        actorUserId: deliverer.userId,
        instanceId: null,
        data: { warehouseId: A.warehouseId, negativeProductIds: [], negativeBalances: {} },
      }),
    ]);
    expect(scheduled).toEqual([{ requestId: sof.id, version: 2 }]);
    const audits = await auditsOf(sof.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(deliverer.userId);
    expect(audits[0]?.data).toMatchObject({ fromStatus: 'approved', lineCount: 2 });
  });

  it('permite negativos, también en un producto sin fila de saldo, y los guarda en el evento', async () => {
    const { usd, noPrice } = A.productIds;
    await seedStock(A, { [usd]: '5' });
    // Dos líneas del mismo producto: el saldo final es el de todo el lote.
    const sof = await seedApproved(A, [
      { productId: usd, quantity: '4.000' },
      { productId: usd, quantity: '3.000' },
      { productId: noPrice, quantity: '2.000' },
    ]);
    expect(await readLevel(A, noPrice)).toBeNull();

    const view = await deliver(deliverer, sof);

    expect(view.status).toBe('delivered');
    expect([...view.negativeProductIds].sort()).toEqual([usd, noPrice].sort());
    expect(await readLevel(A, usd)).toBe('-2.000');
    expect(await readLevel(A, noPrice)).toBe('-2.000');
    expect(await sumMovements(A, usd)).toBe('-2.000');
    expect(await sumMovements(A, noPrice)).toBe('-2.000');
    const [event] = await eventsOf(sof.id);
    expect(event?.data).toEqual({
      warehouseId: A.warehouseId,
      negativeProductIds: expect.arrayContaining([usd, noPrice]) as string[],
      negativeBalances: { [usd]: '-2.000', [noPrice]: '-2.000' },
    });
  });

  it('la vista previa coincide con lo que deja la entrega', async () => {
    const { filter, bolt } = B.productIds;
    await seedStock(B, { [filter]: '3' });
    const sof = await seedApproved(B, [
      { productId: filter, quantity: '5.000' },
      { productId: bolt, quantity: '1.000' },
    ]);

    const preview = await withTenant(bDeliverer.ctx, (tx) => {
      const extras = requestsExtras(testShared(), tx);
      return getDeliveryPreview(
        bDeliverer.ctx,
        { id: sof.id },
        createDeliveryPreviewDeps(tx, extras),
      );
    });

    expect(preview).toMatchObject({ version: 1, warehouseId: B.warehouseId, negativeCount: 2 });
    expect(preview.items.map((i) => [i.productId, i.current, i.after])).toEqual([
      [filter, '3.000', '-2.000'],
      [bolt, null, '-1.000'],
    ]);
    // La vista previa no mueve nada.
    expect(await readLevel(B, filter)).toBe('3.000');

    await deliver(bDeliverer, sof);
    expect(await readLevel(B, filter)).toBe('-2.000');
    expect(await readLevel(B, bolt)).toBe('-1.000');
  });
});

describe('permisos y estado', () => {
  it('sin requests.deliver: Forbidden y no mueve nada', async () => {
    const sof = await seedApproved(A, [{ productId: A.productIds.filter, quantity: '1.000' }]);
    await expect(deliver({ ...requester, ctx: { ...requester.ctx } }, sof)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect((await rowOf(sof.id))?.status).toBe('approved');
    expect(await movementsOf(sof.id)).toHaveLength(0);
  });

  it('un SOF que no está aprobado: InvalidTransition', async () => {
    const id = await insertRequest(A, { status: 'in_approval' });
    await expect(deliver(deliverer, { id, version: 1 })).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
  });

  it('versión vieja: stale_version y no mueve nada', async () => {
    const sof = await seedApproved(A, [{ productId: A.productIds.filter, quantity: '1.000' }]);
    await expect(deliver(deliverer, { id: sof.id, version: 7 })).rejects.toMatchObject({
      reason: 'stale_version',
    });
    expect(await movementsOf(sof.id)).toHaveLength(0);
  });
});

describe('aislamiento entre tenants', () => {
  it('quien entrega en B no ve ni entrega el SOF de A: 404 y nada cambia', async () => {
    const sof = await seedApproved(A, [{ productId: A.productIds.filter, quantity: '1.000' }]);
    await expect(deliver(bDeliverer, sof)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await rowOf(sof.id))?.status).toBe('approved');
    expect(await movementsOf(sof.id)).toHaveLength(0);
  });

  it('la vista previa del SOF de A pedida desde B: 404', async () => {
    const sof = await seedApproved(A, [{ productId: A.productIds.filter, quantity: '1.000' }]);
    await expect(
      withTenant(bDeliverer.ctx, (tx) =>
        getDeliveryPreview(
          bDeliverer.ctx,
          { id: sof.id },
          createDeliveryPreviewDeps(tx, requestsExtras(testShared(), tx)),
        ),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('un warehouse_id ajeno revierte todo: sin movimientos, estado ni evento', async () => {
    const { filter } = A.productIds;
    const sof = await seedApproved(A, [{ productId: filter, quantity: '1.000' }]);
    const before = await readLevel(A, filter);
    // El almacén del documento es de B: la FK no mira el tenant, `recordMovement` sí.
    await getDbAdmin()
      .update(requests)
      .set({ warehouseId: B.warehouseId })
      .where(eq(requests.id, sof.id));

    await expect(deliver(deliverer, sof)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      reason: 'warehouse_not_found',
    });

    expect((await rowOf(sof.id))?.status).toBe('approved');
    expect(await movementsOf(sof.id)).toHaveLength(0);
    expect(await eventsOf(sof.id)).toHaveLength(0);
    expect(await readLevel(A, filter)).toBe(before);
    expect(await readLevel(B, filter)).not.toBe('-1.000');
  });
});

/** Espera (con límite) a que alguna sesión esté bloqueada esperando un lock de fila o de transacción. */
async function waitForLockWaiter(timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await getDbAdmin().execute(
      sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if (rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('La segunda entrega nunca quedó bloqueada en el lock de la solicitud.');
}

describe('concurrencia', () => {
  it('dos entregas del mismo SOF en paralelo: una va bien y la otra da INVALID_TRANSITION', async () => {
    const { bolt } = A.productIds;
    await seedStock(A, { [bolt]: '20' });
    const before = Number(await readLevel(A, bolt));
    const sof = await seedApproved(A, [{ productId: bolt, quantity: '3.000' }]);

    // La primera entrega espera, ya con el lock de la solicitud y antes de cerrar, a que la segunda
    // esté bloqueada en ese lock: el cruce ocurre siempre.
    const holdUntilSecondIsBlocked = (real: ApprovalDeliveryLog): ApprovalDeliveryLog => ({
      async recordDelivered(ctx, input) {
        await waitForLockWaiter();
        return real.recordDelivered(ctx, input);
      },
    });
    const first = withTenant(deliverer.ctx, (tx) => {
      const composed = requestsExtras(testShared(), tx);
      return deliverRequest(
        deliverer.ctx,
        sof,
        createRequestsDeps(tx, {
          ...composed,
          delivery: holdUntilSecondIsBlocked(composed.delivery as ApprovalDeliveryLog),
        }),
      );
    });
    const second = (async () => {
      // La segunda arranca cuando la primera ya tiene su transacción abierta.
      await new Promise((resolve) => setTimeout(resolve, 200));
      return deliver(deliverer, sof);
    })();
    const results = await Promise.allSettled([first, second]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected');
    expect(failed).toMatchObject({ reason: { code: 'INVALID_TRANSITION' } });
    expect(await movementsOf(sof.id)).toHaveLength(1);
    expect(await eventsOf(sof.id)).toHaveLength(1);
    expect(await auditsOf(sof.id)).toHaveLength(1);
    expect(Number(await readLevel(A, bolt))).toBe(before - 3);
    expect((await rowOf(sof.id))?.version).toBe(2);
  });

  it('SOF cruzados [A,B] y [B,A] no se bloquean en cruz', async () => {
    const a = A.productIds.filter;
    const b = A.productIds.usd;
    await seedStock(A, { [a]: '100', [b]: '100' });
    const beforeA = Number(await readLevel(A, a));
    const beforeB = Number(await readLevel(A, b));
    const sofs = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        seedApproved(
          A,
          i % 2 === 0
            ? [
                { productId: a, quantity: '1.000' },
                { productId: b, quantity: '2.000' },
              ]
            : [
                { productId: b, quantity: '2.000' },
                { productId: a, quantity: '1.000' },
              ],
        ),
      ),
    );

    const results = await Promise.allSettled(sofs.map((sof) => deliver(deliverer, sof)));

    expect(results.map((r) => r.status)).toEqual(Array(10).fill('fulfilled'));
    expect(Number(await readLevel(A, a))).toBe(beforeA - 10);
    expect(Number(await readLevel(A, b))).toBe(beforeB - 20);
  }, 60_000);
});

describe('StockRecorder.deliver', () => {
  it('es idempotente por línea: repetir el lote devuelve replayed y no toca el saldo', async () => {
    const { filter } = B.productIds;
    await seedStock(B, { [filter]: '50' });
    const sof = await seedApproved(B, [{ productId: filter, quantity: '4.000' }]);
    const input = {
      requestId: sof.id,
      requestNumber: 'SOF-9999',
      warehouseId: B.warehouseId,
      lines: [{ lineId: sof.lineIds[0] ?? '', productId: filter, quantity: '4.000' }],
    };
    const run = () =>
      withTenant(bDeliverer.ctx, (tx) =>
        createStockRecorder(tx, { client: UNKNOWN_CLIENT }).deliver(bDeliverer.ctx, input),
      );
    const level = Number(await readLevel(B, filter));
    const movements = await countMovements(B, filter);

    const first = await run();
    const second = await run();

    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(Number(await readLevel(B, filter))).toBe(level - 4);
    expect(await countMovements(B, filter)).toBe(movements + 1);
  });
});

describe('rollback', () => {
  it('si falla el evento delivered se revierte todo: stock, movimientos y estado', async () => {
    const { bolt } = B.productIds;
    await seedStock(B, { [bolt]: '10' });
    const before = await readLevel(B, bolt);
    const sof = await seedApproved(B, [{ productId: bolt, quantity: '2.000' }]);
    const failing: ApprovalDeliveryLog = {
      recordDelivered: () => Promise.reject(new Error('engine down')),
    };
    const scheduled: unknown[] = [];

    await expect(
      deliver(bDeliverer, sof, {
        deliveryLog: failing,
        pdf: { schedule: (_ctx, input) => void scheduled.push(input) },
      }),
    ).rejects.toThrow('engine down');

    expect((await rowOf(sof.id))?.status).toBe('approved');
    expect(await movementsOf(sof.id)).toHaveLength(0);
    expect(await readLevel(B, bolt)).toBe(before);
    expect(await eventsOf(sof.id)).toHaveLength(0);
    expect(await auditsOf(sof.id)).toHaveLength(0);
    expect(scheduled).toEqual([]);
  });
});
