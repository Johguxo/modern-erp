// E6-H2 · Importación del stock inicial con la base real, sin Storage ni pg-boss: el trabajo se crea
// con el caso de uso (lector real sobre un CSV o un .xlsx) y el consumidor se llama directo. Cubre
// los movimientos `initial` con su llave, el saldo contra el libro, product_not_found y
// already_has_stock, reentrega, atomicidad, dos trabajos a la vez, 2,000 filas y aislamiento A/B.
import { makeCtx } from '@tests/support/ctx';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import {
  auditEvents,
  importJobs,
  memberships,
  products,
  stockMovements,
  warehouses,
} from '@/db/schema';
import { withTenant } from '@/db/with-tenant';
import {
  createStockImportCreateDeps,
  createStockImportJob,
  createStockImportJobHandler,
  createStockImportProcessDeps,
  createStockImportQueryDeps,
  getStockImportJob,
  processStockImportJob,
  readStockImportRows,
  recordMovement,
} from '@/modules/inventory';
import { recordMovementContract } from '@/modules/inventory/contracts';
import { createSpreadsheetReader } from '@/shared/adapters/spreadsheet-reader';
import { createSpreadsheetWriter } from '@/shared/adapters/spreadsheet-writer';
import { systemClock } from '@/shared/adapters/system-clock';
import { NotFoundError } from '@/shared/errors';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';
import type { JobPayload } from '@/shared/ports/job-queue';

import { createIdentityFixtures } from '../helpers/identity-fixtures';
import { inventoryCtx, readLevel, runInventory, sumMovements } from '../helpers/inventory-fixtures';
import { seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
const reader = createSpreadsheetReader();
const handler = createStockImportJobHandler({ logger: new CapturingLogger() });

/** Un mundo con un usuario que administra el inventario (rol almacén). */
interface World extends RequestsWorld {
  readonly managerId: string;
}

let A: World;

async function world(options: { suspended?: boolean } = {}): Promise<World> {
  const base = await seedRequestsWorld(fx);
  await fx.subscription(
    base.tenantId,
    'starter',
    options.suspended ? { status: 'suspended' } : undefined,
  );
  const manager = (await fx.user()).id;
  await fx.membership(base.tenantId, manager, { roles: ['warehouse'] });
  return { ...base, managerId: manager };
}

const managerCtx = (w: { tenantId: string; managerId: string }) =>
  makeCtx({
    tenantId: w.tenantId,
    userId: w.managerId,
    roles: ['warehouse'],
    permissions: ['inventory.manage'],
  });

const csv = (...lines: string[]) =>
  new TextEncoder().encode(['codigo,cantidad', ...lines].join('\n') + '\n');

/**
 * Crea el trabajo como la acción de confirmar: lee el archivo fuera de la transacción y luego el
 * caso de uso corre en una (withTenant). Devuelve el id.
 */
async function createJob(
  w: { tenantId: string; managerId: string },
  bytes: Uint8Array,
  name = 'stock.csv',
): Promise<string> {
  const ctx = managerCtx(w);
  const rows = await readStockImportRows(ctx, { name, bytes }, { reader });
  const result = await withTenant({ tenantId: w.tenantId, userId: w.managerId }, (tx) =>
    createStockImportJob(
      ctx,
      { rows },
      createStockImportCreateDeps(tx, {
        client: UNKNOWN_CLIENT,
        queue: { enqueue: () => Promise.resolve('queue-1') },
        afterCommit: () => undefined,
      }),
    ),
  );
  return result.jobId;
}

/** Lo que el worker recibe de la cola. */
const runJob = (w: { tenantId: string; managerId: string }, jobId: string) =>
  handler({
    id: `queue-${jobId}`,
    payload: {
      tenantId: w.tenantId,
      userId: w.managerId,
      jobId,
      requestId: 'req-test',
    } satisfies JobPayload,
  });

async function jobRow(jobId: string) {
  const [row] = await getDbAdmin().select().from(importJobs).where(eq(importJobs.id, jobId));
  return row;
}

async function movementsOf(tenantId: string) {
  return getDbAdmin()
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.tenantId, tenantId))
    .orderBy(stockMovements.createdAt, stockMovements.idempotencyKey);
}

async function completedAudits(tenantId: string, jobId: string) {
  return getDbAdmin()
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.tenantId, tenantId),
        eq(auditEvents.action, 'import_job.completed'),
        eq(auditEvents.entityId, jobId),
      ),
    );
}

async function insertProducts(tenantId: string, count: number, prefix: string) {
  const rows = Array.from({ length: count }, (_, i) => ({
    tenantId,
    code: `${prefix}-${String(i).padStart(4, '0')}`,
    name: `Producto ${i}`,
    unit: 'UND',
  }));
  for (let i = 0; i < rows.length; i += 500) {
    await getDbAdmin()
      .insert(products)
      .values(rows.slice(i, i + 500));
  }
  return rows.map((r) => r.code);
}

beforeAll(async () => {
  A = await world();
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('registro del stock inicial', () => {
  it('registra un movimiento initial por fila con su llave, el saldo cuadra y marca product_not_found y already_has_stock', async () => {
    // USD-4 ya tiene historia que suma 0: sigue contando como «ya tiene movimientos».
    const seed = inventoryCtx(A);
    await runInventory(seed, (deps) =>
      recordMovement(
        seed,
        recordMovementContract.inputSchema.parse({
          items: [
            { type: 'receipt', productId: A.productIds.usd, quantity: '5' },
            { type: 'adjustment', productId: A.productIds.usd, quantity: '-5' },
          ],
        }),
        deps,
      ),
    );
    const before = (await movementsOf(A.tenantId)).length;

    const jobId = await createJob(
      A,
      csv('fil-1,14', 'PER-2,2.5', 'GHOST-9,1', 'USD-4,3', 'SIN-3,0.001'),
    );
    expect((await jobRow(jobId))?.status).toBe('pending');
    expect((await jobRow(jobId))?.payload).not.toBeNull();

    await runJob(A, jobId);

    const job = await jobRow(jobId);
    expect(job).toMatchObject({
      status: 'completed',
      payload: null,
      summary: { total: 5, recorded: 3, failed: 2 },
    });
    expect(job?.finishedAt).not.toBeNull();
    expect(job?.errors).toEqual([
      { row: 4, code: 'GHOST-9', field: 'code', reason: 'product_not_found', params: {} },
      { row: 5, code: 'USD-4', field: 'code', reason: 'already_has_stock', params: {} },
    ]);

    const initial = (await movementsOf(A.tenantId)).filter((m) => m.type === 'initial');
    expect(initial.length).toBe((await movementsOf(A.tenantId)).length - before);
    expect(
      initial.map((m) => [m.idempotencyKey, m.quantity, m.actorUserId, m.note, m.requestId]),
    ).toEqual(
      expect.arrayContaining([
        [`import:${jobId}:2`, '14.000', A.managerId, null, null],
        [`import:${jobId}:3`, '2.500', A.managerId, null, null],
        [`import:${jobId}:6`, '0.001', A.managerId, null, null],
      ]),
    );
    expect(initial).toHaveLength(3);
    expect(initial.every((m) => m.warehouseId === A.warehouseId)).toBe(true);

    // La suma de los movimientos es el saldo; el rechazado no se tocó.
    for (const [productId, expected] of [
      [A.productIds.filter, '14.000'],
      [A.productIds.bolt, '2.500'],
      [A.productIds.noPrice, '0.001'],
      [A.productIds.usd, '0.000'],
    ] as const) {
      expect(await readLevel(A, productId)).toBe(expected);
      expect(Number(await sumMovements(A, productId))).toBe(Number(expected));
    }

    const audits = await completedAudits(A.tenantId, jobId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: A.managerId,
      entityType: 'import_job',
      data: { kind: 'stock', summary: { total: 5, recorded: 3, failed: 2 } },
    });
  });

  it('volver a subir el mismo archivo se rechaza: todas las filas ya tienen stock', async () => {
    const before = (await movementsOf(A.tenantId)).length;
    await expect(createJob(A, csv('FIL-1,14', 'PER-2,2.5'))).rejects.toMatchObject({
      reason: 'no_valid_rows',
    });
    expect((await movementsOf(A.tenantId)).length).toBe(before);
  });

  it('re-entregar el mismo job (ya completado) se omite: ni movimientos ni auditoría nuevos', async () => {
    const w = await world();
    const jobId = await createJob(w, csv('FIL-1,7'));
    await runJob(w, jobId);
    const movements = await movementsOf(w.tenantId);
    expect(movements).toHaveLength(1);

    await runJob(w, jobId);
    const outcome = await withTenant({ tenantId: w.tenantId, userId: w.managerId }, (tx) =>
      processStockImportJob(
        managerCtx(w),
        { tenantId: w.tenantId, jobId },
        createStockImportProcessDeps(tx, { client: UNKNOWN_CLIENT }),
      ),
    );

    expect(outcome).toEqual({ status: 'skipped' });
    expect(await movementsOf(w.tenantId)).toEqual(movements);
    expect(await completedAudits(w.tenantId, jobId)).toHaveLength(1);
    expect(await readLevel(w, w.productIds.filter)).toBe('7.000');
  });
});

describe('fallos', () => {
  it('si falla un lote se revierte todo: ni movimientos ni saldos, y el trabajo sigue pendiente', async () => {
    const w = await world();
    const codes = await insertProducts(w.tenantId, 600, 'ATOM');
    const jobId = await createJob(w, csv(...codes.map((code) => `${code},1`)));
    let inserts = 0;

    await expect(
      withTenant({ tenantId: w.tenantId, userId: w.managerId }, (tx) => {
        const deps = createStockImportProcessDeps(tx, { client: UNKNOWN_CLIENT });
        return processStockImportJob(
          managerCtx(w),
          { tenantId: w.tenantId, jobId },
          {
            ...deps,
            inventory: {
              ...deps.inventory,
              stock: {
                ...deps.inventory.stock,
                // El segundo lote (501 en adelante) falla a la mitad.
                insertMovement: (tenantId, movement) => {
                  inserts += 1;
                  if (inserts > 550) throw new Error('boom');
                  return deps.inventory.stock.insertMovement(tenantId, movement);
                },
              },
            },
          },
        );
      }),
    ).rejects.toThrow('boom');

    expect(inserts).toBe(551);
    expect(await movementsOf(w.tenantId)).toEqual([]);
    const levels = await getDbAdmin().execute(
      sql`select count(*)::int as n from stock_levels where tenant_id = ${w.tenantId}`,
    );
    expect(levels[0]).toMatchObject({ n: 0 });
    expect((await jobRow(jobId))?.status).toBe('pending');
  });

  it('un error inesperado deja el trabajo failed/unexpected y el handler no relanza', async () => {
    const w = await world();
    await getDbAdmin()
      .update(warehouses)
      .set({ isDefault: false })
      .where(eq(warehouses.tenantId, w.tenantId));
    const [job] = await getDbAdmin()
      .insert(importJobs)
      .values({
        tenantId: w.tenantId,
        kind: 'stock',
        createdBy: w.managerId,
        payload: { rows: [{ row: 2, values: { code: 'FIL-1', quantity: '1' } }] },
      })
      .returning({ id: importJobs.id });

    await runJob(w, job?.id ?? '');

    expect(await jobRow(job?.id ?? '')).toMatchObject({
      status: 'failed',
      payload: null,
      summary: { failureReason: 'unexpected' },
    });
    expect(await movementsOf(w.tenantId)).toEqual([]);
  });

  it('un usuario que perdió el permiso al procesar → failed/not_allowed', async () => {
    const w = await world();
    const jobId = await createJob(w, csv('FIL-1,1'));
    await getDbAdmin()
      .update(memberships)
      .set({ roles: ['requester'] })
      .where(eq(memberships.userId, w.managerId));

    await runJob(w, jobId);

    expect(await jobRow(jobId)).toMatchObject({
      status: 'failed',
      summary: { failureReason: 'not_allowed' },
    });
    expect(await movementsOf(w.tenantId)).toEqual([]);
  });

  it('un tenant en solo lectura al procesar → failed/tenant_read_only', async () => {
    const w = await world({ suspended: true });
    const jobId = await createJob(w, csv('FIL-1,1'));

    await runJob(w, jobId);

    expect(await jobRow(jobId)).toMatchObject({
      status: 'failed',
      summary: { failureReason: 'tenant_read_only' },
    });
    expect(await movementsOf(w.tenantId)).toEqual([]);
  });
});

describe('concurrencia', () => {
  it('dos trabajos a la vez del mismo tenant: uno registra y el otro ve already_has_stock', async () => {
    const w = await world();
    // Los dos se crean antes de que alguno corra, así que ambos pasan la validación de la creación.
    const first = await createJob(w, csv('FIL-1,10', 'PER-2,1'));
    const second = await createJob(w, csv('FIL-1,20', 'SIN-3,2'));

    await Promise.all([runJob(w, first), runJob(w, second)]);

    const jobs = [await jobRow(first), await jobRow(second)];
    expect(jobs.map((j) => j?.status)).toEqual(['completed', 'completed']);
    const summaries = jobs.map((j) => j?.summary as { recorded: number; failed: number });
    expect(summaries.reduce((n, s) => n + s.recorded, 0)).toBe(3);
    expect(summaries.reduce((n, s) => n + s.failed, 0)).toBe(1);
    const errors = jobs.flatMap((j) => j?.errors as { reason: string; code: string }[]);
    expect(errors).toEqual([
      expect.objectContaining({ reason: 'already_has_stock', code: 'FIL-1' }),
    ]);

    // Un solo movimiento de FIL-1 y su saldo es lo que quedó registrado.
    const filter = (await movementsOf(w.tenantId)).filter(
      (m) => m.productId === w.productIds.filter,
    );
    expect(filter).toHaveLength(1);
    expect(await readLevel(w, w.productIds.filter)).toBe(filter[0]?.quantity);
    expect((await movementsOf(w.tenantId)).length).toBe(3);
  });
});

describe('aislamiento entre tenants', () => {
  it('importar en A no toca a B, un código solo de B no existe en A y el trabajo de A no se ve desde B', async () => {
    const a = await world();
    const b = await world();
    await getDbAdmin()
      .insert(products)
      .values({ tenantId: b.tenantId, code: 'ONLY-B', name: 'Solo de B', unit: 'UND' });

    const jobId = await createJob(a, csv('FIL-1,5', 'ONLY-B,3'));
    await runJob(a, jobId);

    expect(await jobRow(jobId)).toMatchObject({
      status: 'completed',
      summary: { total: 2, recorded: 1, failed: 1 },
      errors: [{ row: 3, code: 'ONLY-B', field: 'code', reason: 'product_not_found' }],
    });
    expect(await readLevel(a, a.productIds.filter)).toBe('5.000');
    // B quedó intacto: sin movimientos ni saldo, y el mismo código sigue libre para importar.
    expect(await movementsOf(b.tenantId)).toEqual([]);
    expect(await readLevel(b, b.productIds.filter)).toBeNull();

    // B no ve ni lee el trabajo de A (RLS + filtro por tenant).
    await expect(
      withTenant({ tenantId: b.tenantId, userId: b.managerId }, (tx) =>
        getStockImportJob(
          managerCtx(b),
          { id: jobId },
          createStockImportQueryDeps(tx, { clock: systemClock }),
        ),
      ),
    ).rejects.toThrow(NotFoundError);
    const visibleFromB = await withTenant({ tenantId: b.tenantId, userId: b.managerId }, (tx) =>
      tx
        .select({ id: importJobs.id })
        .from(importJobs)
        .where(inArray(importJobs.id, [jobId])),
    );
    expect(visibleFromB).toEqual([]);
    // Y A sí lo lee, con su resultado.
    const view = await withTenant({ tenantId: a.tenantId, userId: a.managerId }, (tx) =>
      getStockImportJob(
        managerCtx(a),
        { id: jobId },
        createStockImportQueryDeps(tx, { clock: systemClock }),
      ),
    );
    expect(view).toMatchObject({ status: 'completed', summary: { recorded: 1 } });

    // Lo ya importado en A no hace que B vea «ya tiene stock».
    const bJob = await createJob(b, csv('FIL-1,8'));
    await runJob(b, bJob);
    expect(await readLevel(b, b.productIds.filter)).toBe('8.000');
  });

  it('un trabajo de A procesado con el tenant de B no hace nada (el trabajo no existe en B)', async () => {
    const a = await world();
    const b = await world();
    const jobId = await createJob(a, csv('FIL-1,1'));

    await runJob({ tenantId: b.tenantId, managerId: b.managerId }, jobId);

    expect((await jobRow(jobId))?.status).toBe('pending');
    expect(await movementsOf(a.tenantId)).toEqual([]);
    expect(await movementsOf(b.tenantId)).toEqual([]);
  });
});

describe('rendimiento', () => {
  it('2,000 filas en un .xlsx: leer + crear el trabajo + procesarlo en menos de 30 segundos', async () => {
    const w = await world();
    const codes = await insertProducts(w.tenantId, 2000, 'PERF');
    const xlsx = await createSpreadsheetWriter().writeWorkbook([
      {
        name: 'Stock',
        rows: [['Código', 'Cantidad'], ...codes.map((code, i) => [code, `${(i % 500) + 0.25}`])],
        textColumns: [0, 1],
      },
    ]);

    const started = performance.now();
    const jobId = await createJob(w, xlsx, 'stock.xlsx');
    await runJob(w, jobId);
    const elapsedMs = performance.now() - started;

    expect(await jobRow(jobId)).toMatchObject({
      status: 'completed',
      summary: { total: 2000, recorded: 2000, failed: 0 },
    });
    expect(elapsedMs).toBeLessThan(30_000);
    const movements = await movementsOf(w.tenantId);
    expect(movements).toHaveLength(2000);
    expect(movements.every((m) => m.type === 'initial')).toBe(true);
    // El libro y el saldo coinciden en conjunto.
    const [totals] = await getDbAdmin().execute(sql`
      select
        (select coalesce(sum(quantity), 0)::text from stock_movements where tenant_id = ${w.tenantId}) as ledger,
        (select coalesce(sum(quantity), 0)::text from stock_levels where tenant_id = ${w.tenantId}) as levels`);
    expect(totals?.ledger).toBe(totals?.levels);
  }, 120_000);
});
