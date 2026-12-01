import { makeCtx } from '@tests/support/ctx';
import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/shared/errors';

import { recordMovementContract } from '../contracts';
import { inputSchema as stockLevelsInput } from '../contracts/get-stock-levels';
import type { NegativeStockPolicy } from '../domain/balance';

import { getStockLevels } from './get-stock-levels';
import type {
  InventoryDeps,
  NewMovement,
  StockLevel,
  StockRepository,
  StoredMovement,
} from './ports';
import { recordMovement } from './record-movement';

const WAREHOUSE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_WAREHOUSE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const FOREIGN_WAREHOUSE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const P1 = '00000000-0000-4000-8000-000000000001';
const P2 = '00000000-0000-4000-8000-000000000002';
const P3 = '00000000-0000-4000-8000-000000000003';
const REQUEST = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const LINE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const STOCKER = makeCtx({ permissions: ['inventory.manage'] });
const DELIVERER = makeCtx({ permissions: ['requests.deliver'] });

class MemoryStock implements StockRepository {
  readonly movements: StoredMovement[] = [];
  readonly balances = new Map<string, Decimal>();
  readonly lockOrder: string[] = [];

  insertMovement(_tenantId: string, movement: NewMovement): Promise<StoredMovement | null> {
    const key = movement.idempotencyKey;
    if (key !== null && this.movements.some((m) => m.idempotencyKey === key)) {
      return Promise.resolve(null);
    }
    const stored = { ...movement, id: `m-${this.movements.length + 1}` };
    this.movements.push(stored);
    return Promise.resolve(stored);
  }

  findMovementByKey(_tenantId: string, key: string): Promise<StoredMovement | null> {
    return Promise.resolve(this.movements.find((m) => m.idempotencyKey === key) ?? null);
  }

  applyDelta(_t: string, _w: string, productId: string, delta: string): Promise<string> {
    this.lockOrder.push(productId);
    const next = (this.balances.get(productId) ?? new Decimal(0)).plus(delta);
    this.balances.set(productId, next);
    return Promise.resolve(next.toFixed(3));
  }

  levels(_t: string, _w: string, productIds: readonly string[]): Promise<StockLevel[]> {
    return Promise.resolve(
      productIds.flatMap((productId) => {
        const balance = this.balances.get(productId);
        return balance ? [{ productId, quantity: balance.toFixed(3) }] : [];
      }),
    );
  }
}

function setup(options: { negativePolicy?: NegativeStockPolicy; known?: string[] } = {}) {
  const stock = new MemoryStock();
  const known = new Set(options.known ?? [P1, P2, P3]);
  const deps: InventoryDeps = {
    stock,
    catalog: {
      listProducts: () => Promise.resolve({ items: [], total: 0 }),
      defaultWarehouseId: () => Promise.resolve(WAREHOUSE),
      warehouseExists: (_ctx, id) => Promise.resolve(id === WAREHOUSE || id === OTHER_WAREHOUSE),
      existingProductIds: (_ctx, ids) =>
        Promise.resolve(new Set(ids.filter((id) => known.has(id)))),
    },
    negativePolicy: options.negativePolicy ?? 'allow',
  };
  return { stock, deps };
}

const parse = (items: unknown[]) => recordMovementContract.inputSchema.parse({ items });
const initial = (productId: string, quantity: string, extra: object = {}) => ({
  type: 'initial',
  productId,
  quantity,
  ...extra,
});
const delivery = (productId: string, quantity: string, extra: object = {}) => ({
  type: 'delivery_out',
  productId,
  quantity,
  requestId: REQUEST,
  requestLineId: LINE,
  ...extra,
});

describe('recordMovement', () => {
  it('suma el stock inicial y devuelve el saldo, en el orden de la entrada', async () => {
    const { stock, deps } = setup();
    const result = await recordMovement(
      STOCKER,
      parse([initial(P2, '5'), initial(P1, '14.5')]),
      deps,
    );

    expect(result.warehouseId).toBe(WAREHOUSE);
    expect(result.movements.map((m) => [m.productId, m.quantity, m.balance, m.replayed])).toEqual([
      [P2, '5.000', '5.000', false],
      [P1, '14.500', '14.500', false],
    ]);
    expect(stock.movements.every((m) => m.actorUserId === STOCKER.userId)).toBe(true);
    expect(result.negativeProductIds).toEqual([]);
  });

  it('toma los saldos en orden de productId aunque la entrada venga desordenada', async () => {
    const { stock, deps } = setup();
    await recordMovement(
      STOCKER,
      parse([initial(P3, '1'), initial(P1, '1'), initial(P2, '1')]),
      deps,
    );
    expect(stock.lockOrder).toEqual([P1, P2, P3]);
  });

  it('delivery_out resta y marca los productos que quedan negativos (política allow)', async () => {
    const { stock, deps } = setup();
    await recordMovement(STOCKER, parse([initial(P1, '2')]), deps);
    const result = await recordMovement(
      DELIVERER,
      parse([delivery(P1, '3'), delivery(P2, '1')]),
      deps,
    );

    expect(result.movements.map((m) => [m.quantity, m.balance])).toEqual([
      ['-3.000', '-1.000'],
      ['-1.000', '-1.000'],
    ]);
    expect(result.negativeProductIds.sort()).toEqual([P1, P2]);
    expect(stock.movements.at(-1)?.requestId).toBe(REQUEST);
  });

  it('balances trae el saldo final por producto aunque las llaves se apliquen al revés de la entrada', async () => {
    const { deps } = setup();
    // La llave 'a' se aplica antes que la 'b' pese a venir después en la entrada.
    const result = await recordMovement(
      DELIVERER,
      parse([
        delivery(P1, '1', { idempotencyKey: 'deliver:b' }),
        delivery(P1, '2', { idempotencyKey: 'deliver:a' }),
        delivery(P2, '4', { idempotencyKey: 'deliver:c' }),
      ]),
      deps,
    );

    // Orden de aplicación: a (-2 → -2), b (-1 → -3). El último de la entrada (a) trae el saldo
    // intermedio; `balances` debe traer el final.
    expect(result.movements[1]?.balance).toBe('-2.000');
    expect(result.balances).toEqual({ [P1]: '-3.000', [P2]: '-4.000' });
  });

  it('en una repetición, balances trae el saldo actual del producto', async () => {
    const { deps } = setup();
    const items = parse([delivery(P1, '1', { idempotencyKey: 'deliver:a' })]);
    await recordMovement(DELIVERER, items, deps);
    const again = await recordMovement(DELIVERER, items, deps);
    expect(again.movements[0]?.replayed).toBe(true);
    expect(again.balances).toEqual({ [P1]: '-1.000' });
  });

  it('con la política reject lanza ConflictError insufficient_stock', async () => {
    const { deps } = setup({ negativePolicy: 'reject' });
    await expect(recordMovement(DELIVERER, parse([delivery(P1, '1')]), deps)).rejects.toMatchObject(
      { code: 'CONFLICT', reason: 'insufficient_stock' },
    );
  });

  it('exige inventory.manage salvo en delivery_out, que exige requests.deliver', async () => {
    const { deps } = setup();
    await expect(recordMovement(DELIVERER, parse([initial(P1, '1')]), deps)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(recordMovement(STOCKER, parse([delivery(P1, '1')]), deps)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(recordMovement(makeCtx(), parse([initial(P1, '1')]), deps)).rejects.toThrow(
      ForbiddenError,
    );
    // Un lote mixto necesita ambos permisos.
    await expect(
      recordMovement(STOCKER, parse([initial(P1, '1'), delivery(P1, '1')]), deps),
    ).rejects.toThrow(ForbiddenError);
  });

  it('usa el almacén del lote si es del tenant y el por defecto si no viene', async () => {
    const { stock, deps } = setup();
    const chosen = await recordMovement(
      STOCKER,
      recordMovementContract.inputSchema.parse({
        warehouseId: OTHER_WAREHOUSE,
        items: [initial(P1, '1')],
      }),
      deps,
    );
    expect(chosen.warehouseId).toBe(OTHER_WAREHOUSE);
    expect(stock.movements[0]?.warehouseId).toBe(OTHER_WAREHOUSE);

    const byDefault = await recordMovement(STOCKER, parse([initial(P1, '1')]), deps);
    expect(byDefault.warehouseId).toBe(WAREHOUSE);
  });

  it('un almacén que no es del tenant es NotFoundError warehouse_not_found y no escribe', async () => {
    const { stock, deps } = setup();
    const input = recordMovementContract.inputSchema.parse({
      warehouseId: FOREIGN_WAREHOUSE,
      items: [initial(P1, '1')],
    });
    await expect(recordMovement(STOCKER, input, deps)).rejects.toMatchObject({
      name: 'NotFoundError',
      reason: 'warehouse_not_found',
    });
    expect(stock.movements).toEqual([]);
  });

  it('el permiso por tipo se revisa antes de validar los datos', async () => {
    const { deps } = setup();
    // Cantidad inválida (0) que sí pasaría el permiso: debe ganar el Forbidden.
    const input = { items: [{ ...parse([initial(P1, '1')]).items[0]!, quantity: '0.000' }] };
    await expect(recordMovement(DELIVERER, { ...input, warehouseId: null }, deps)).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('un producto que no es del tenant es NotFoundError y no escribe nada', async () => {
    const { stock, deps } = setup({ known: [P1] });
    await expect(
      recordMovement(STOCKER, parse([initial(P1, '1'), initial(P2, '1')]), deps),
    ).rejects.toThrow(NotFoundError);
    expect(stock.movements).toHaveLength(0);
  });

  it('valida cantidad y referencias aunque no pase por el contrato', async () => {
    const { deps } = setup();
    const raw = (items: object[]) => ({ items }) as unknown as Parameters<typeof recordMovement>[1];
    const base = {
      productId: P1,
      requestId: null,
      requestLineId: null,
      note: null,
      idempotencyKey: null,
    };
    await expect(
      recordMovement(STOCKER, raw([{ ...base, type: 'initial', quantity: '-1' }]), deps),
    ).rejects.toThrow(ValidationError);
    await expect(
      recordMovement(DELIVERER, raw([{ ...base, type: 'delivery_out', quantity: '1' }]), deps),
    ).rejects.toThrow(ValidationError);
    await expect(
      recordMovement(STOCKER, raw([{ ...base, type: 'initial', quantity: 'abc' }]), deps),
    ).rejects.toThrow(ValidationError);
  });

  it('ajuste con signo: resta si es negativo', async () => {
    const { deps } = setup();
    await recordMovement(STOCKER, parse([initial(P1, '10')]), deps);
    const result = await recordMovement(
      STOCKER,
      parse([{ type: 'adjustment', productId: P1, quantity: '-4.25', note: 'merma' }]),
      deps,
    );
    expect(result.movements[0]).toMatchObject({ quantity: '-4.250', balance: '5.750' });
  });

  describe('idempotencia', () => {
    it('repetir la llave con los mismos datos devuelve lo registrado sin tocar el saldo', async () => {
      const { stock, deps } = setup();
      const items = [delivery(P1, '2', { idempotencyKey: 'deliver:l1' })];
      const first = await recordMovement(DELIVERER, parse(items), deps);
      const second = await recordMovement(DELIVERER, parse(items), deps);

      expect(first.movements[0]?.replayed).toBe(false);
      expect(second.movements[0]).toMatchObject({
        id: first.movements[0]?.id,
        replayed: true,
        quantity: '-2.000',
        balance: '-2.000',
      });
      expect(stock.movements).toHaveLength(1);
      expect(stock.balances.get(P1)?.toFixed(3)).toBe('-2.000');
      expect(second.negativeProductIds).toEqual([]);
    });

    it('la misma llave con otros datos es ConflictError movement_key_reused', async () => {
      const { deps } = setup();
      await recordMovement(
        DELIVERER,
        parse([delivery(P1, '2', { idempotencyKey: 'deliver:l1' })]),
        deps,
      );
      await expect(
        recordMovement(
          DELIVERER,
          parse([delivery(P1, '3', { idempotencyKey: 'deliver:l1' })]),
          deps,
        ),
      ).rejects.toThrow(ConflictError);
      await expect(
        recordMovement(
          DELIVERER,
          parse([delivery(P2, '2', { idempotencyKey: 'deliver:l1' })]),
          deps,
        ),
      ).rejects.toMatchObject({ reason: 'movement_key_reused' });
    });
  });
});

describe('getStockLevels', () => {
  it('devuelve solo los productos con saldo, sin tratar la falta de fila como cero', async () => {
    const { deps } = setup();
    await recordMovement(STOCKER, parse([initial(P1, '14')]), deps);
    const result = await getStockLevels(
      makeCtx({ permissions: ['requests.create'] }),
      stockLevelsInput.parse({ productIds: [P1, P2, P1] }),
      deps,
    );
    expect(result).toEqual({
      warehouseId: WAREHOUSE,
      levels: [{ productId: P1, quantity: '14.000' }],
    });
  });

  it('con warehouseId consulta ese almacén del tenant', async () => {
    const { deps } = setup();
    await recordMovement(STOCKER, parse([initial(P1, '14')]), deps);
    const result = await getStockLevels(
      DELIVERER,
      stockLevelsInput.parse({ warehouseId: OTHER_WAREHOUSE, productIds: [P1] }),
      deps,
    );
    expect(result.warehouseId).toBe(OTHER_WAREHOUSE);
  });

  it('un almacén ajeno al tenant: NotFound warehouse_not_found', async () => {
    const { deps } = setup();
    await expect(
      getStockLevels(
        DELIVERER,
        stockLevelsInput.parse({ warehouseId: FOREIGN_WAREHOUSE, productIds: [P1] }),
        deps,
      ),
    ).rejects.toMatchObject({ constructor: NotFoundError, reason: 'warehouse_not_found' });
  });

  it('exige algún permiso de inventario, catálogo o solicitudes', async () => {
    const { deps } = setup();
    await expect(
      getStockLevels(makeCtx({ permissions: [] }), { productIds: [] }, deps),
    ).rejects.toThrow(ForbiddenError);
  });

  it('sin productos no consulta', async () => {
    const { deps } = setup();
    await expect(getStockLevels(STOCKER, { productIds: [] }, deps)).resolves.toEqual({
      warehouseId: WAREHOUSE,
      levels: [],
    });
  });
});

describe('contrato recordMovement', () => {
  const invalid = (items: unknown[]) =>
    recordMovementContract.inputSchema.safeParse({ items }).success;

  it('rechaza cantidades mal formadas, de signo incorrecto o cero', () => {
    expect(invalid([initial(P1, '1.0001')])).toBe(false);
    expect(invalid([initial(P1, '-1')])).toBe(false);
    expect(invalid([initial(P1, '0')])).toBe(false);
    expect(invalid([{ type: 'adjustment', productId: P1, quantity: '0.000' }])).toBe(false);
    expect(invalid([{ type: 'adjustment', productId: P1, quantity: '-1' }])).toBe(true);
    expect(invalid([initial(P1, '1e3')])).toBe(false);
  });

  it('delivery_out exige solicitud y línea', () => {
    expect(invalid([{ type: 'delivery_out', productId: P1, quantity: '1' }])).toBe(false);
    expect(invalid([delivery(P1, '1')])).toBe(true);
  });

  it('exige al menos un ítem y limita nota y llave', () => {
    expect(invalid([])).toBe(false);
    expect(invalid([initial(P1, '1', { note: 'x'.repeat(501) })])).toBe(false);
    expect(invalid([initial(P1, '1', { idempotencyKey: 'k'.repeat(121) })])).toBe(false);
    expect(invalid([initial(P1, '1', { note: '', idempotencyKey: '' })])).toBe(true);
  });

  it('normaliza vacíos a null', () => {
    const parsed = parse([initial(P1, '1', { note: '  ', idempotencyKey: '' })]);
    expect(parsed.items[0]).toMatchObject({ note: null, idempotencyKey: null, requestId: null });
  });
});
