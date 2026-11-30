// E6-H1 · Grants de app_user (migración 0026), RLS entre tenants, checks e índices de
// stock_levels y stock_movements. Las operaciones se prueban dentro de withTenant(A): si fallan con
// "permission denied" (42501), es el grant el que las niega.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { stockLevels, stockMovements } from '@/db/schema';
import { withTenant } from '@/db/with-tenant';

import { capturePgError, createIdentityFixtures } from '../helpers/identity-fixtures';
import { seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
let A: RequestsWorld;
let B: RequestsWorld;
let movementA: string;
let movementB: string;

const scope = (world: RequestsWorld) => ({ tenantId: world.tenantId, userId: world.userId });
const admin = () => getDbAdmin();

const movementValues = (world: RequestsWorld, extra: Record<string, unknown> = {}) =>
  ({
    tenantId: world.tenantId,
    warehouseId: world.warehouseId,
    productId: world.productIds.filter,
    type: 'initial',
    quantity: '10.000',
    actorUserId: world.userId,
    ...extra,
  }) as typeof stockMovements.$inferInsert;

async function insertMovement(world: RequestsWorld, extra: Record<string, unknown> = {}) {
  const [row] = await admin()
    .insert(stockMovements)
    .values(movementValues(world, extra))
    .returning({ id: stockMovements.id });
  if (!row) throw new Error('movimiento no creado');
  return row.id;
}

beforeAll(async () => {
  A = await seedRequestsWorld(fx);
  B = await seedRequestsWorld(fx);
  movementA = await insertMovement(A);
  movementB = await insertMovement(B);
  await admin()
    .insert(stockLevels)
    .values([
      {
        tenantId: A.tenantId,
        warehouseId: A.warehouseId,
        productId: A.productIds.filter,
        quantity: '10.000',
      },
      {
        tenantId: B.tenantId,
        warehouseId: B.warehouseId,
        productId: B.productIds.filter,
        quantity: '10.000',
      },
    ]);
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

async function expectDenied(fn: () => Promise<unknown>): Promise<void> {
  const error = await capturePgError(fn);
  expect(error.code).toBe('42501');
  expect(error.message).toContain('permission denied');
}

describe('grants de app_user', () => {
  it('stock_movements: solo insert y lectura (UPDATE y DELETE → 42501)', async () => {
    await expectDenied(() =>
      withTenant(scope(A), (tx) =>
        tx.execute(sql`update stock_movements set note = 'x' where id = ${movementA}`),
      ),
    );
    await expectDenied(() =>
      withTenant(scope(A), (tx) =>
        tx.execute(sql`delete from stock_movements where id = ${movementA}`),
      ),
    );
    const [row] = await withTenant(scope(A), (tx) =>
      tx
        .insert(stockMovements)
        .values(movementValues(A, { quantity: '1.000' }))
        .returning({ id: stockMovements.id }),
    );
    expect(row?.id).toBeTruthy();
    const rows = await withTenant(scope(A), (tx) => tx.select().from(stockMovements));
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });

  it('stock_levels: sin DELETE; UPDATE solo de cantidad y fecha', async () => {
    await expectDenied(() =>
      withTenant(scope(A), (tx) =>
        tx.execute(sql`delete from stock_levels where tenant_id = ${A.tenantId}`),
      ),
    );
    for (const statement of [
      sql`update stock_levels set tenant_id = ${B.tenantId} where tenant_id = ${A.tenantId}`,
      sql`update stock_levels set product_id = ${A.productIds.bolt} where tenant_id = ${A.tenantId}`,
      sql`update stock_levels set warehouse_id = ${A.warehouseId} where tenant_id = ${A.tenantId}`,
    ]) {
      await expectDenied(() => withTenant(scope(A), (tx) => tx.execute(statement)));
    }
    await withTenant(scope(A), (tx) =>
      tx
        .update(stockLevels)
        .set({ quantity: '7.500', updatedAt: new Date() })
        .where(eq(stockLevels.tenantId, A.tenantId)),
    );
    const [row] = await admin()
      .select()
      .from(stockLevels)
      .where(eq(stockLevels.tenantId, A.tenantId));
    expect(row?.quantity).toBe('7.500');
  });

  it('stock_levels: el upsert del saldo (ON CONFLICT DO UPDATE de cantidad y fecha) funciona', async () => {
    const upsert = (setClause: ReturnType<typeof sql>) =>
      withTenant(scope(A), (tx) =>
        tx.execute(sql`
          insert into stock_levels (tenant_id, warehouse_id, product_id, quantity)
          values (${A.tenantId}, ${A.warehouseId}, ${A.productIds.filter}, '1.000')
          on conflict (tenant_id, warehouse_id, product_id)
          do update set ${setClause}`),
      );

    await upsert(sql`quantity = stock_levels.quantity + excluded.quantity, updated_at = now()`);
    await expectDenied(() => upsert(sql`product_id = excluded.product_id`));
  });
});

describe('aislamiento entre tenants (RLS)', () => {
  it('A no ve movimientos ni saldos de B', async () => {
    const movements = await withTenant(scope(A), (tx) => tx.select().from(stockMovements));
    expect(movements.every((m) => m.tenantId === A.tenantId)).toBe(true);
    expect(movements.some((m) => m.id === movementB)).toBe(false);
    const levels = await withTenant(scope(A), (tx) => tx.select().from(stockLevels));
    expect(levels.every((l) => l.tenantId === A.tenantId)).toBe(true);
  });

  it('A no puede insertar filas con el tenant de B', async () => {
    const movement = await capturePgError(() =>
      withTenant(scope(A), (tx) => tx.insert(stockMovements).values(movementValues(B))),
    );
    expect(movement.code).toBe('42501');
    const level = await capturePgError(() =>
      withTenant(scope(A), (tx) =>
        tx.insert(stockLevels).values({
          tenantId: B.tenantId,
          warehouseId: B.warehouseId,
          productId: B.productIds.bolt,
          quantity: '1.000',
        }),
      ),
    );
    expect(level.code).toBe('42501');
  });

  it('A no actualiza el saldo de B (0 filas)', async () => {
    const updated = await withTenant(scope(A), (tx) =>
      tx
        .update(stockLevels)
        .set({ quantity: '99.000' })
        .where(eq(stockLevels.tenantId, B.tenantId))
        .returning({ quantity: stockLevels.quantity }),
    );
    expect(updated).toHaveLength(0);
    const [row] = await admin()
      .select()
      .from(stockLevels)
      .where(eq(stockLevels.tenantId, B.tenantId));
    expect(row?.quantity).toBe('10.000');
  });
});

describe('checks e índices', () => {
  // Una fila puede violar varios checks a la vez; Postgres informa uno de ellos (orden no garantizado),
  // así que se acepta cualquiera de los que aplican.
  const rejects = async (extra: Record<string, unknown>, constraint: string | RegExp) => {
    const error = await capturePgError(() => insertMovement(A, extra));
    expect(error.code).toBe('23514');
    if (typeof constraint === 'string') expect(error.message).toContain(constraint);
    else expect(error.message).toMatch(constraint);
  };

  it('tipo inválido y cantidad cero', async () => {
    // Un tipo desconocido viola el check de tipo y también el de signo.
    await rejects({ type: 'transfer' }, /stock_movements_(type|sign)_check/);
    await rejects({ type: 'adjustment', quantity: '0.000' }, 'stock_movements_quantity_nonzero');
  });

  it('el signo depende del tipo', async () => {
    await rejects({ type: 'initial', quantity: '-1.000' }, 'stock_movements_sign_check');
    await rejects({ type: 'receipt', quantity: '-1.000' }, 'stock_movements_sign_check');
    // Sin solicitud, una salida positiva viola el signo y también las referencias obligatorias.
    await rejects(
      { type: 'delivery_out', quantity: '1.000' },
      /stock_movements_(sign|delivery_refs)_check/,
    );
    await insertMovement(A, { type: 'adjustment', quantity: '-2.000' });
    await insertMovement(A, { type: 'adjustment', quantity: '2.000' });
  });

  it('delivery_out exige solicitud y línea', async () => {
    await rejects(
      { type: 'delivery_out', quantity: '-1.000' },
      'stock_movements_delivery_refs_check',
    );
  });

  it('nota de hasta 500 y llave de hasta 120 caracteres', async () => {
    await rejects({ note: 'x'.repeat(501) }, 'stock_movements_note_check');
    await rejects({ idempotencyKey: 'k'.repeat(121) }, 'stock_movements_key_check');
    await insertMovement(A, { note: 'x'.repeat(500), idempotencyKey: 'k'.repeat(120) });
  });

  it('la llave es única por tenant (y se puede repetir entre tenants)', async () => {
    await insertMovement(A, { idempotencyKey: 'dup-1' });
    const error = await capturePgError(() => insertMovement(A, { idempotencyKey: 'dup-1' }));
    expect(error.code).toBe('23505');
    await insertMovement(B, { idempotencyKey: 'dup-1' });
    // Sin llave: se pueden repetir.
    await insertMovement(A);
    await insertMovement(A);
  });

  it('una cantidad fuera de numeric(14,3) falla con 22003', async () => {
    const error = await capturePgError(() =>
      insertMovement(A, { type: 'receipt', quantity: '100000000000.000' }),
    );
    expect(error.code).toBe('22003');
  });
});
