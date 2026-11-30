// E6-H1 · recordMovement contra la base real: libro y saldo en la misma transacción, reversión,
// idempotencia, desborde, permisos y aislamiento entre tenants (producto de B usado desde A).
import Decimal from 'decimal.js';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { requestLines, stockMovements } from '@/db/schema';
import { getStockLevels, recordMovement } from '@/modules/inventory';
import { getStockLevelsContract, recordMovementContract } from '@/modules/inventory/contracts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/shared/errors';

import {
  countMovements,
  inventoryCtx,
  readLevel,
  runInventory,
  sumMovements,
} from '../helpers/inventory-fixtures';
import { createIdentityFixtures } from '../helpers/identity-fixtures';
import { insertRequest, seedRequestsWorld, type RequestsWorld } from '../helpers/requests-fixtures';

const fx = createIdentityFixtures();
let A: RequestsWorld;
let B: RequestsWorld;

const input = (items: unknown[]) => recordMovementContract.inputSchema.parse({ items });
const initial = (productId: string, quantity: string, extra: object = {}) => ({
  type: 'initial',
  productId,
  quantity,
  ...extra,
});

beforeAll(async () => {
  A = await seedRequestsWorld(fx);
  B = await seedRequestsWorld(fx);
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

async function deliveryRefs(world: RequestsWorld) {
  const requestId = await insertRequest(world);
  const [line] = await getDbAdmin()
    .insert(requestLines)
    .values({
      tenantId: world.tenantId,
      requestId,
      lineNo: 1,
      productId: world.productIds.noPrice,
      productCodeSnapshot: 'SIN-3',
      descriptionSnapshot: 'Sin precio',
      unitSnapshot: 'UND',
      quantity: '1.000',
      unitPrice: '0.0000',
      subtotal: '0.00',
    })
    .returning({ id: requestLines.id });
  if (!line) throw new Error('línea no creada');
  return { requestId, requestLineId: line.id };
}

describe('libro y saldo', () => {
  it('registra el movimiento y crea el saldo; la suma de movimientos es el saldo', async () => {
    const ctx = inventoryCtx(A);
    const product = A.productIds.filter;
    expect(await readLevel(A, product)).toBeNull();

    const first = await runInventory(ctx, (deps) =>
      recordMovement(ctx, input([initial(product, '14')]), deps),
    );
    expect(first.warehouseId).toBe(A.warehouseId);
    expect(first.movements[0]).toMatchObject({ quantity: '14.000', balance: '14.000' });

    await runInventory(ctx, (deps) =>
      recordMovement(
        ctx,
        input([{ type: 'adjustment', productId: product, quantity: '-2.5', note: 'merma' }]),
        deps,
      ),
    );
    expect(await readLevel(A, product)).toBe('11.500');
    expect(await sumMovements(A, product)).toBe('11.500');

    const [row] = await getDbAdmin()
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.productId, product));
    expect(row).toMatchObject({ tenantId: A.tenantId, actorUserId: A.userId });
  });

  it('delivery_out descuenta, guarda la solicitud y la línea y marca el saldo negativo', async () => {
    const ctx = inventoryCtx(A);
    const refs = await deliveryRefs(A);
    const product = A.productIds.noPrice;
    const result = await runInventory(ctx, (deps) =>
      recordMovement(
        ctx,
        input([
          {
            type: 'delivery_out',
            productId: product,
            quantity: '3',
            ...refs,
            idempotencyKey: `deliver:${refs.requestLineId}`,
          },
        ]),
        deps,
      ),
    );
    expect(result.movements[0]).toMatchObject({ quantity: '-3.000', balance: '-3.000' });
    expect(result.negativeProductIds).toEqual([product]);
    expect(await readLevel(A, product)).toBe('-3.000');
    expect(await sumMovements(A, product)).toBe('-3.000');
  });

  it('con la política reject revierte el movimiento y el saldo', async () => {
    const ctx = inventoryCtx(A);
    const refs = await deliveryRefs(A);
    const product = A.productIds.usd;
    const before = await countMovements(A, product);
    await expect(
      runInventory(
        ctx,
        (deps) =>
          recordMovement(
            ctx,
            input([{ type: 'delivery_out', productId: product, quantity: '1', ...refs }]),
            deps,
          ),
        { negativePolicy: 'reject' },
      ),
    ).rejects.toThrow(ConflictError);
    expect(await countMovements(A, product)).toBe(before);
    expect(await readLevel(A, product)).toBeNull();
  });

  it('si quien llama falla después, movimiento y saldo se revierten juntos', async () => {
    const ctx = inventoryCtx(A);
    const product = A.productIds.bolt;
    await expect(
      runInventory(ctx, async (deps) => {
        await recordMovement(ctx, input([initial(product, '9')]), deps);
        throw new Error('falla posterior del llamador');
      }),
    ).rejects.toThrow('falla posterior');
    expect(await readLevel(A, product)).toBeNull();
    expect(await countMovements(A, product)).toBe(0);
  });

  it('un lote es atómico: si un ítem falla no queda ninguno', async () => {
    const ctx = inventoryCtx(A);
    const product = A.productIds.bolt;
    await expect(
      runInventory(ctx, (deps) =>
        recordMovement(
          ctx,
          input([
            initial(product, '5'),
            initial(product, '99999999999.999'),
            initial(product, '99999999999.999'),
          ]),
          deps,
        ),
      ),
    ).rejects.toThrow(ValidationError);
    expect(await readLevel(A, product)).toBeNull();
    expect(await countMovements(A, product)).toBe(0);
  });
});

describe('desborde', () => {
  it('un saldo que no cabe en numeric(14,3) es quantity_out_of_range', async () => {
    const ctx = inventoryCtx(A);
    const product = A.productIds.usd;
    await runInventory(ctx, (deps) =>
      recordMovement(ctx, input([initial(product, '99999999999.999')]), deps),
    );
    const error = await runInventory(ctx, (deps) =>
      recordMovement(ctx, input([initial(product, '1')]), deps),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({ reason: 'quantity_out_of_range' });
    expect(await readLevel(A, product)).toBe('99999999999.999');
  });
});

describe('idempotencia', () => {
  it('repetir la llave con los mismos datos no toca el saldo', async () => {
    const ctx = inventoryCtx(A);
    const product = A.productIds.filter;
    const items = [initial(product, '1', { idempotencyKey: 'import:job-1:7' })];
    const before = await readLevel(A, product);
    const first = await runInventory(ctx, (deps) => recordMovement(ctx, input(items), deps));
    const again = await runInventory(ctx, (deps) => recordMovement(ctx, input(items), deps));

    expect(first.movements[0]?.replayed).toBe(false);
    expect(again.movements[0]).toMatchObject({ replayed: true, id: first.movements[0]?.id });
    expect(Number(await readLevel(A, product)) - Number(before)).toBe(1);
    expect(await sumMovements(A, product)).toBe(await readLevel(A, product));
  });

  it('la misma llave con otra cantidad es movement_key_reused y no cambia nada', async () => {
    const ctx = inventoryCtx(A);
    const product = A.productIds.filter;
    const before = await readLevel(A, product);
    const error = await runInventory(ctx, (deps) =>
      recordMovement(
        ctx,
        input([initial(product, '5', { idempotencyKey: 'import:job-1:7' })]),
        deps,
      ),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ reason: 'movement_key_reused' });
    expect(await readLevel(A, product)).toBe(before);
  });
});

describe('permisos y tenants', () => {
  it('sin el permiso del tipo, Forbidden y nada escrito', async () => {
    const product = A.productIds.bolt;
    const deliverer = inventoryCtx(A, ['requests.deliver']);
    await expect(
      runInventory(deliverer, (deps) =>
        recordMovement(deliverer, input([initial(product, '1')]), deps),
      ),
    ).rejects.toThrow(ForbiddenError);
    expect(await countMovements(A, product)).toBe(0);
  });

  it('A no puede mover el producto de B (la FK no mira el tenant)', async () => {
    const ctx = inventoryCtx(A);
    const foreign = B.productIds.filter;
    await expect(
      runInventory(ctx, (deps) => recordMovement(ctx, input([initial(foreign, '1')]), deps)),
    ).rejects.toThrow(NotFoundError);
    expect(await countMovements(B, foreign)).toBe(0);
    expect(await readLevel(B, foreign)).toBeNull();
    expect(await readLevel(A, foreign)).toBeNull();
  });

  it('con warehouseId usa ese almacén del tenant; el de otro tenant es NotFound y nada se escribe', async () => {
    const ctx = inventoryCtx(A);
    const product = A.productIds.noPrice;
    const levelBefore = await readLevel(A, product);
    const movementsBefore = await countMovements(A, product);
    const own = await runInventory(ctx, (deps) =>
      recordMovement(
        ctx,
        recordMovementContract.inputSchema.parse({
          warehouseId: A.warehouseId,
          items: [initial(product, '2')],
        }),
        deps,
      ),
    );
    expect(own.warehouseId).toBe(A.warehouseId);

    const foreign = recordMovementContract.inputSchema.parse({
      warehouseId: B.warehouseId,
      items: [initial(product, '2')],
    });
    await expect(
      runInventory(ctx, (deps) => recordMovement(ctx, foreign, deps)),
    ).rejects.toMatchObject({ name: 'NotFoundError', reason: 'warehouse_not_found' });
    expect(await readLevel(A, product)).toBe(new Decimal(levelBefore ?? '0').plus(2).toFixed(3));
    expect(await countMovements(A, product)).toBe(movementsBefore + 1);
  });

  it('el saldo de B no se ve ni se mezcla con el de A', async () => {
    const ctxB = inventoryCtx(B);
    await runInventory(ctxB, (deps) =>
      recordMovement(ctxB, input([initial(B.productIds.filter, '40')]), deps),
    );
    const ctxA = inventoryCtx(A);
    const seen = await runInventory(ctxA, (deps) =>
      getStockLevels(
        ctxA,
        getStockLevelsContract.inputSchema.parse({
          productIds: [A.productIds.filter, B.productIds.filter],
        }),
        deps,
      ),
    );
    expect(seen.warehouseId).toBe(A.warehouseId);
    expect(seen.levels.map((l) => l.productId)).toEqual([A.productIds.filter]);
    expect(await readLevel(B, B.productIds.filter)).toBe('40.000');
  });
});
