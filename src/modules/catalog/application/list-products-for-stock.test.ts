// E6-H2 · listProductsForStock: permiso propio y sin filtrar por estado.
import { makeCtx } from '@tests/support/ctx';
import { describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/shared/errors';

import { listProductsForStock } from './list-products-for-stock';
import type { ProductRepository } from './ports';

function deps() {
  const calls: unknown[][] = [];
  const products = {
    list: (...args: unknown[]) => {
      calls.push(args);
      return Promise.resolve({ items: [], total: 0 });
    },
  } as unknown as ProductRepository;
  return { products, calls };
}

const input = { q: 'fil', page: 2, pageSize: 10 };

describe('listProductsForStock', () => {
  it('lists every status for inventory.manage alone', async () => {
    const { products, calls } = deps();
    const ctx = makeCtx({ permissions: ['inventory.manage'] });
    const page = await listProductsForStock(ctx, input, { products });
    expect(calls[0]).toEqual([
      ctx.tenantId,
      { q: 'fil', status: 'all' },
      { page: 2, pageSize: 10 },
    ]);
    expect(page).toEqual({ items: [], total: 0, page: 2, pageSize: 10 });
  });

  it('accepts catalog.manage and rejects other permissions', async () => {
    const { products } = deps();
    await expect(
      listProductsForStock(makeCtx({ permissions: ['catalog.manage'] }), input, { products }),
    ).resolves.toBeDefined();
    await expect(
      listProductsForStock(makeCtx({ permissions: ['requests.create'] }), input, { products }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
