// E6-H3 · batchedLevels: la consulta de saldos se parte en lotes de 50 sin perder ni repetir productos.
import { makeCtx } from '@tests/support/ctx';
import { describe, expect, it } from 'vitest';

import { batchedLevels } from './requests';

const WAREHOUSE = '88888888-8888-4888-8888-888888888881';
const id = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;

describe('batchedLevels', () => {
  it('con 120 productos hace 3 consultas de 50, 50 y 20 y devuelve cada uno una vez', async () => {
    const batches: number[] = [];
    const levels = batchedLevels((_ctx, input) => {
      batches.push(input.productIds.length);
      return Promise.resolve(
        input.productIds.map((productId) => ({ productId, quantity: '1.000' })),
      );
    });
    const productIds = Array.from({ length: 120 }, (_, i) => id(i));

    const found = await levels(makeCtx(), {
      warehouseId: WAREHOUSE,
      // Con repetidos: se consultan una sola vez.
      productIds: [...productIds, productIds[0] as string],
    });

    expect(batches).toEqual([50, 50, 20]);
    expect(found.map((level) => level.productId)).toEqual(productIds);
  });

  it('con 51 productos, el último queda en un segundo lote', async () => {
    const batches: string[][] = [];
    const levels = batchedLevels((_ctx, input) => {
      batches.push([...input.productIds]);
      return Promise.resolve([]);
    });
    await levels(makeCtx(), {
      warehouseId: WAREHOUSE,
      productIds: Array.from({ length: 51 }, (_, i) => id(i)),
    });
    expect(batches.map((b) => b.length)).toEqual([50, 1]);
    expect(batches[1]).toEqual([id(50)]);
  });
});
