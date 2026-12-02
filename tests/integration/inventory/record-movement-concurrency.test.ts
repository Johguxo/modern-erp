// E6-H1 · Concurrencia real de recordMovement: cada llamada corre en su propia transacción y
// conexión. El saldo se actualiza con un upsert atómico, así que no se pierde ninguna suma aunque
// el producto no tenga fila previa; los lotes cruzados toman los locks en orden de productId y no se
// bloquean en cruz; la misma llave en paralelo registra un solo movimiento.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases } from '@/db/admin';
import { recordMovement } from '@/modules/inventory';
import { recordMovementContract } from '@/modules/inventory/contracts';

import { createIdentityFixtures } from '../helpers/identity-fixtures';
import {
  countMovements,
  inventoryCtx,
  readLevel,
  runInventory,
  sumMovements,
} from '../helpers/inventory-fixtures';
import { seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
const TOTAL = 20;
let world: RequestsWorld;

const input = (items: unknown[]) => recordMovementContract.inputSchema.parse({ items });
const initial = (productId: string, quantity: string, extra: object = {}) => ({
  type: 'initial',
  productId,
  quantity,
  ...extra,
});

beforeAll(async () => {
  world = await seedRequestsWorld(fx);
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('recordMovement concurrente', () => {
  it('20 movimientos simultáneos sobre un producto sin fila previa: saldo = suma = movimientos', async () => {
    const ctx = inventoryCtx(world);
    const product = world.productIds.filter;
    expect(await readLevel(world, product)).toBeNull();

    const started = performance.now();
    await Promise.all(
      Array.from({ length: TOTAL }, (_, i) =>
        runInventory(ctx, (deps) =>
          // 1.000 + i * 0.125: cantidades distintas con decimales exactos.
          recordMovement(ctx, input([initial(product, (1 + i * 0.125).toFixed(3))]), deps),
        ),
      ),
    );
    const elapsedMs = Math.round(performance.now() - started);

    // Σ (1 + i/8) para i = 0..19 = 20 + 190/8 = 43.75
    process.stdout.write(`[E6-H1] ${TOTAL} movimientos concurrentes en ${elapsedMs} ms\n`);
    expect(await readLevel(world, product)).toBe('43.750');
    expect(await sumMovements(world, product)).toBe('43.750');
    expect(await countMovements(world, product)).toBe(TOTAL);
  }, 60_000);

  it('lotes cruzados [A,B] y [B,A] no se bloquean en cruz', async () => {
    const ctx = inventoryCtx(world);
    const a = world.productIds.bolt;
    const b = world.productIds.noPrice;
    const batches = Array.from({ length: TOTAL }, (_, i) =>
      i % 2 === 0 ? [initial(a, '1'), initial(b, '2')] : [initial(b, '2'), initial(a, '1')],
    );

    await Promise.all(
      batches.map((items) => runInventory(ctx, (deps) => recordMovement(ctx, input(items), deps))),
    );

    expect(await readLevel(world, a)).toBe('20.000');
    expect(await readLevel(world, b)).toBe('40.000');
    expect(await sumMovements(world, a)).toBe('20.000');
    expect(await sumMovements(world, b)).toBe('40.000');
  }, 60_000);

  it('la misma llave en paralelo registra un solo movimiento', async () => {
    const ctx = inventoryCtx(world);
    const product = world.productIds.usd;
    const items = [initial(product, '7', { idempotencyKey: 'import:job-9:1' })];

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        runInventory(ctx, (deps) => recordMovement(ctx, input(items), deps)),
      ),
    );

    const inserted = results.filter((r) => r.movements[0]?.replayed === false);
    expect(inserted).toHaveLength(1);
    expect(results.filter((r) => r.movements[0]?.replayed === true)).toHaveLength(9);
    expect(new Set(results.map((r) => r.movements[0]?.id)).size).toBe(1);
    expect(await countMovements(world, product)).toBe(1);
    expect(await readLevel(world, product)).toBe('7.000');
  }, 60_000);
});
