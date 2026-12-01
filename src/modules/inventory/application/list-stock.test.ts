// E6-H2 · listStock con un catálogo y un saldo en memoria: cruce con el almacén por defecto, null sin
// saldo, inactivos incluidos, sin almacén y permisos.
import { makeCtx } from '@tests/support/ctx';
import { describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError } from '@/shared/errors';

import { inputSchema } from '../contracts/list-stock';

import { listStock } from './list-stock';
import type { CatalogProduct, InventoryDeps, StockLevel } from './ports';

const MANAGER = makeCtx({ permissions: ['inventory.manage'] });
const P1 = '00000000-0000-4000-8000-000000000001';
const P2 = '00000000-0000-4000-8000-000000000002';
const P3 = '00000000-0000-4000-8000-000000000003';

const PRODUCTS: CatalogProduct[] = [
  { id: P1, code: 'A-1', name: 'Alfa', unit: 'UND', active: true },
  { id: P2, code: 'B-2', name: 'Beta', unit: 'KG', active: false },
  { id: P3, code: 'C-3', name: 'Gamma', unit: 'UND', active: true },
];

function setup(options: { warehouse?: boolean } = {}) {
  const asked: { q: string | null; page: number; pageSize: number }[] = [];
  const deps: Pick<InventoryDeps, 'stock' | 'catalog'> = {
    catalog: {
      listProducts: (_ctx, input) => {
        asked.push(input);
        return Promise.resolve({ items: PRODUCTS, total: 3 });
      },
      defaultWarehouseId: () =>
        options.warehouse === false
          ? Promise.reject(new NotFoundError({ message: 'No default warehouse' }))
          : Promise.resolve('w1'),
      warehouseExists: () => Promise.resolve(true),
      existingProductIds: () => Promise.resolve(new Set()),
    },
    stock: {
      levels: (): Promise<StockLevel[]> =>
        Promise.resolve([
          { productId: P1, quantity: '14' },
          { productId: P2, quantity: '-2.5' },
        ]),
      insertMovement: () => Promise.reject(new Error('read only')),
      findMovementByKey: () => Promise.reject(new Error('read only')),
      applyDelta: () => Promise.reject(new Error('read only')),
    },
  };
  return { deps, asked };
}

describe('listStock', () => {
  it('crosses products with balances, using null when there is no row', async () => {
    const { deps, asked } = setup();
    const page = await listStock(MANAGER, inputSchema.parse({ q: ' al ' }), deps);
    expect(asked).toEqual([{ q: 'al', page: 1, pageSize: 25 }]);
    expect(page.items.map((i) => [i.code, i.stock, i.active])).toEqual([
      ['A-1', '14.000', true],
      ['B-2', '-2.500', false],
      ['C-3', null, true],
    ]);
    expect(page).toMatchObject({ total: 3, page: 1, pageSize: 25 });
  });

  it('returns everything as null without a default warehouse', async () => {
    const { deps } = setup({ warehouse: false });
    const page = await listStock(MANAGER, inputSchema.parse({}), deps);
    expect(page.items.map((i) => i.stock)).toEqual([null, null, null]);
  });

  it('requires inventory.manage', async () => {
    const { deps } = setup();
    await expect(
      listStock(makeCtx({ permissions: ['catalog.manage'] }), inputSchema.parse({}), deps),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('list stock input', () => {
  it('treats blank search as null and validates the page size', () => {
    expect(inputSchema.parse({ q: '   ' }).q).toBeNull();
    expect(() => inputSchema.parse({ pageSize: 101 })).toThrow();
  });
});
