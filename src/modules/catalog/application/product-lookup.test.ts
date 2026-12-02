// E6-H2 · Búsqueda de productos por código y rótulos por id, con un repositorio en memoria.
import { makeCtx } from '@tests/support/ctx';
import { describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/shared/errors';

import { findProductsByCodes } from './find-products-by-codes';
import { listProductLabels } from './list-product-labels';
import type { ProductRepository, ProductView } from './ports';

const ROWS: ProductView[] = [
  {
    id: 'p1',
    code: 'FIL-1',
    name: 'Filtro',
    unit: 'UND',
    category: null,
    referencePrice: null,
    currency: null,
    active: true,
  },
  {
    id: 'p2',
    code: 'OLD-2',
    name: 'Viejo',
    unit: 'KG',
    category: 'X',
    referencePrice: null,
    currency: null,
    active: false,
  },
];

function deps() {
  const calls: { codes: readonly string[] }[] = [];
  const products = {
    findByCodes: (_tenantId: string, codes: readonly string[]) => {
      calls.push({ codes });
      return Promise.resolve(ROWS.filter((row) => codes.includes(row.code)));
    },
    findByIds: (_tenantId: string, ids: readonly string[]) =>
      Promise.resolve(ROWS.filter((row) => ids.includes(row.id))),
  } as unknown as ProductRepository;
  return { products, calls };
}

const MANAGER = makeCtx({ permissions: ['inventory.manage'] });

describe('findProductsByCodes', () => {
  it('normalizes and deduplicates codes and returns active and inactive products', async () => {
    const { products, calls } = deps();
    const result = await findProductsByCodes(
      MANAGER,
      { codes: [' fil-1 ', 'FIL-1', 'old-2', '', 'nope'] },
      { products },
    );
    expect(calls[0]?.codes).toEqual(['FIL-1', 'OLD-2', 'NOPE']);
    expect(result.map((p) => [p.code, p.active])).toEqual([
      ['FIL-1', true],
      ['OLD-2', false],
    ]);
  });

  it('accepts catalog.manage and rejects other permissions', async () => {
    const { products } = deps();
    await expect(
      findProductsByCodes(
        makeCtx({ permissions: ['catalog.manage'] }),
        { codes: [] },
        { products },
      ),
    ).resolves.toEqual([]);
    await expect(
      findProductsByCodes(
        makeCtx({ permissions: ['requests.create'] }),
        { codes: [] },
        { products },
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('listProductLabels', () => {
  it('returns id, code and name only', async () => {
    const { products } = deps();
    const result = await listProductLabels(
      MANAGER,
      { productIds: ['p2', 'p2', 'zz'] },
      { products },
    );
    expect(result).toEqual([{ id: 'p2', code: 'OLD-2', name: 'Viejo' }]);
  });

  it('returns nothing for no ids and rejects without permission', async () => {
    const { products } = deps();
    await expect(listProductLabels(MANAGER, { productIds: [] }, { products })).resolves.toEqual([]);
    await expect(
      listProductLabels(
        makeCtx({ permissions: ['requests.create'] }),
        { productIds: [] },
        { products },
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
