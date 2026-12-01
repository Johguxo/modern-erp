// E2-H1 · Casos de uso del catálogo con repositorios en memoria (la base se prueba en integración).
import { makeCtx } from '@tests/support/ctx';
import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError } from '@/shared/errors';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';

import { getCatalogLabels } from './get-catalog-labels';
import { getCatalogRefs } from './get-catalog-refs';
import { getDefaultWarehouse, warehouseExists } from './get-default-warehouse';
import { listProducts } from './list-products';
import type {
  CostCenterFields,
  CostCenterView,
  ListFilter,
  MasterRepository,
  MasterView,
  ProductDeps,
  ProductSearchDeps,
  ProductFields,
  ProductRepository,
  StockReader,
  ProductView,
} from './ports';
import { searchProducts } from './search-products';
import { setCostCenterActive } from './set-cost-center-active';
import { setProductActive } from './set-product-active';
import { upsertCostCenter } from './upsert-cost-center';
import { upsertProduct } from './upsert-product';

/** Sin saldos registrados: todos los productos sin stock. */
const NO_STOCK: StockReader = { levels: () => Promise.resolve(new Map()) };

const MANAGER = makeCtx({ roles: ['admin'], permissions: ['catalog.manage', 'requests.create'] });
const REQUESTER = makeCtx({ permissions: ['requests.create'] });
const CORRECTOR = makeCtx({ permissions: ['requests.correct_line'] });
const NOBODY = makeCtx({ permissions: ['approvals.decide'] });

function memoryRepo<V extends MasterView, F extends object>(): MasterRepository<V, F> & {
  rows: V[];
  lastFilter: ListFilter | null;
} {
  let counter = 0;
  const repo = {
    rows: [] as V[],
    lastFilter: null as ListFilter | null,
    list(_tenantId: string, filter: ListFilter) {
      repo.lastFilter = filter;
      const items = repo.rows.filter(
        (r) => filter.status === 'all' || r.active === (filter.status === 'active'),
      );
      return Promise.resolve({ items, total: items.length });
    },
    lockById(_tenantId: string, id: string) {
      return Promise.resolve(repo.rows.find((r) => r.id === id) ?? null);
    },
    create(_tenantId: string, input: F & { readonly code: string }) {
      if (repo.rows.some((r) => r.code === input.code)) {
        return Promise.reject(
          new ConflictError({ reason: 'code_taken', params: { code: input.code } }),
        );
      }
      counter += 1;
      const row = { id: `id-${counter}`, active: true, name: '', ...input } as unknown as V;
      repo.rows.push(row);
      return Promise.resolve(row);
    },
    update(_tenantId: string, id: string, fields: F) {
      const index = repo.rows.findIndex((r) => r.id === id);
      const next = { ...repo.rows[index], ...fields } as unknown as V;
      repo.rows[index] = next;
      return Promise.resolve(next);
    },
    findActiveByIds(_tenantId: string, ids: readonly string[]) {
      return Promise.resolve(repo.rows.filter((r) => r.active && ids.includes(r.id)));
    },
    findByIds(_tenantId: string, ids: readonly string[]) {
      return Promise.resolve(repo.rows.filter((r) => ids.includes(r.id)));
    },
    setActive(_tenantId: string, id: string, active: boolean) {
      const index = repo.rows.findIndex((r) => r.id === id);
      repo.rows[index] = { ...repo.rows[index], active } as unknown as V;
      return Promise.resolve();
    },
  };
  return repo;
}

function setup() {
  const audit: { action: string; entityId: string | null; data: Record<string, unknown> }[] = [];
  const products = Object.assign(memoryRepo<ProductView, ProductFields>(), {
    search: () => Promise.resolve([]),
    findByCodes: () => Promise.resolve([]),
  }) as ProductRepository & ReturnType<typeof memoryRepo<ProductView, ProductFields>>;
  const costCenters = memoryRepo<CostCenterView, CostCenterFields>();
  const log = {
    record: (entry: { action: string; entityId: string | null; data: Record<string, unknown> }) => {
      audit.push(entry);
      return Promise.resolve();
    },
  };
  const base = { audit: log, client: UNKNOWN_CLIENT };
  const productDeps: ProductDeps = { ...base, products };
  return { audit, products, costCenters, productDeps, costDeps: { ...base, costCenters } };
}

const PRODUCT = {
  code: 'PR-001',
  name: 'Tornillo',
  unit: 'UND',
  category: null,
  referencePrice: '1.5000',
  currency: 'PEN' as const,
};

const NO_WAREHOUSES = {
  findDefault: () => Promise.resolve(null),
  findById: () => Promise.resolve(null),
};

describe('upsertProduct', () => {
  it('crea y audita product.created', async () => {
    const s = setup();

    const result = await upsertProduct(MANAGER, PRODUCT, s.productDeps);

    expect(result).toMatchObject({ created: true, changed: true });
    expect(s.audit.map((a) => a.action)).toEqual(['product.created']);
  });

  it('exige catalog.manage', async () => {
    const s = setup();

    await expect(upsertProduct(REQUESTER, PRODUCT, s.productDeps)).rejects.toThrow(ForbiddenError);
    expect(s.products.rows).toHaveLength(0);
  });

  it('código repetido: ConflictError code_taken y no audita', async () => {
    const s = setup();
    await upsertProduct(MANAGER, PRODUCT, s.productDeps);

    const error = await upsertProduct(MANAGER, PRODUCT, s.productDeps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).reason).toBe('code_taken');
    expect(s.audit).toHaveLength(1);
  });

  it('actualiza solo lo que cambió, sin tocar el código, y audita el diff', async () => {
    const s = setup();
    const { item } = await upsertProduct(MANAGER, PRODUCT, s.productDeps);

    const result = await upsertProduct(
      MANAGER,
      { ...PRODUCT, id: item.id, code: 'OTRO', name: 'Tornillo 1/4', referencePrice: '2.0000' },
      s.productDeps,
    );

    expect(result).toMatchObject({ created: false, changed: true });
    expect(result.item.code).toBe('PR-001');
    expect(s.audit.at(-1)).toMatchObject({
      action: 'product.updated',
      data: {
        changes: {
          name: { from: 'Tornillo', to: 'Tornillo 1/4' },
          referencePrice: { from: '1.5000', to: '2.0000' },
        },
      },
    });
  });

  it('sin cambios no escribe ni audita', async () => {
    const s = setup();
    const { item } = await upsertProduct(MANAGER, PRODUCT, s.productDeps);

    const result = await upsertProduct(MANAGER, { ...PRODUCT, id: item.id }, s.productDeps);

    expect(result.changed).toBe(false);
    expect(s.audit).toHaveLength(1);
  });

  it('id inexistente: NotFoundError', async () => {
    const s = setup();

    await expect(upsertProduct(MANAGER, { ...PRODUCT, id: 'nope' }, s.productDeps)).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe('setProductActive / setCostCenterActive', () => {
  it('desactiva y reactiva con su evento, y no repite si ya está así', async () => {
    const s = setup();
    const { item } = await upsertProduct(MANAGER, PRODUCT, s.productDeps);

    expect(await setProductActive(MANAGER, { id: item.id, active: false }, s.productDeps)).toEqual({
      changed: true,
    });
    expect(await setProductActive(MANAGER, { id: item.id, active: false }, s.productDeps)).toEqual({
      changed: false,
    });
    await setProductActive(MANAGER, { id: item.id, active: true }, s.productDeps);

    expect(s.audit.map((a) => a.action)).toEqual([
      'product.created',
      'product.deactivated',
      'product.reactivated',
    ]);
  });

  it('exige catalog.manage y falla con id ajeno', async () => {
    const s = setup();
    const { item } = await upsertCostCenter(MANAGER, { code: 'CC-1', name: 'Obra' }, s.costDeps);

    await expect(
      setCostCenterActive(REQUESTER, { id: item.id, active: false }, s.costDeps),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      setCostCenterActive(MANAGER, { id: 'otro', active: false }, s.costDeps),
    ).rejects.toThrow(NotFoundError);
  });
});

describe('lecturas', () => {
  it('catalog.manage ve el filtro de estado; quien solo crea SOF ve solo activos', async () => {
    const s = setup();
    const query = { q: null, status: 'inactive' as const, page: 1, pageSize: 25 };

    await listProducts(MANAGER, query, s.productDeps);
    expect(s.products.lastFilter?.status).toBe('inactive');

    await listProducts(REQUESTER, query, s.productDeps);
    expect(s.products.lastFilter?.status).toBe('active');
  });

  it('sin permiso de lectura: ForbiddenError', async () => {
    const s = setup();

    await expect(
      listProducts(NOBODY, { q: null, status: 'all', page: 1, pageSize: 25 }, s.productDeps),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      searchProducts(NOBODY, { q: 'a' }, { products: s.products, stock: NO_STOCK }),
    ).rejects.toThrow(ForbiddenError);
    await expect(getDefaultWarehouse(NOBODY, { warehouses: NO_WAREHOUSES })).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('searchProducts acota el límite a 50', async () => {
    let received = 0;
    const deps = {
      products: {
        search: (_t: string, _q: string, limit: number) => {
          received = limit;
          return Promise.resolve([]);
        },
      },
      stock: NO_STOCK,
    } as unknown as ProductSearchDeps;

    await searchProducts(REQUESTER, { q: ' tor ', limit: 500 }, deps);

    expect(received).toBe(50);
  });

  it('searchProducts agrega el stock por producto y null si no hay saldo', async () => {
    const hit = (id: string) => ({
      id,
      code: id,
      name: id,
      unit: 'UND',
      category: null,
      referencePrice: null,
      currency: null,
    });
    const asked: string[][] = [];
    const stock: StockReader = {
      levels: (_ctx, ids) => {
        asked.push([...ids]);
        return Promise.resolve(
          new Map([
            ['a', '14.000'],
            ['c', '-2.500'],
          ]),
        );
      },
    };
    const deps = {
      products: { search: () => Promise.resolve([hit('a'), hit('b'), hit('c')]) },
      stock,
    } as unknown as ProductSearchDeps;

    const { items } = await searchProducts(REQUESTER, { q: '' }, deps);

    expect(items.map((i) => [i.id, i.stock])).toEqual([
      ['a', '14.000'],
      ['b', null],
      ['c', '-2.500'],
    ]);
    expect(asked).toEqual([['a', 'b', 'c']]);
  });

  it('searchProducts sin resultados no consulta el stock', async () => {
    let called = false;
    const deps = {
      products: { search: () => Promise.resolve([]) },
      stock: {
        levels: () => {
          called = true;
          return Promise.resolve(new Map());
        },
      },
    } as unknown as ProductSearchDeps;
    await expect(searchProducts(REQUESTER, { q: 'zzz' }, deps)).resolves.toEqual({ items: [] });
    expect(called).toBe(false);
  });

  it('getDefaultWarehouse también sirve a quien mueve stock', async () => {
    const warehouse = { id: 'w1', code: 'PRINCIPAL', name: 'Principal' };
    for (const permission of ['inventory.manage', 'requests.deliver'] as const) {
      await expect(
        getDefaultWarehouse(makeCtx({ permissions: [permission] }), {
          warehouses: {
            findDefault: () => Promise.resolve(warehouse),
            findById: () => Promise.resolve(warehouse),
          },
        }),
      ).resolves.toEqual(warehouse);
    }
  });

  it('getDefaultWarehouse: NotFoundError si no hay', async () => {
    await expect(getDefaultWarehouse(REQUESTER, { warehouses: NO_WAREHOUSES })).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe('getCatalogRefs', () => {
  it('devuelve solo los activos pedidos, sin repetir ids', async () => {
    const s = setup();
    await upsertProduct(MANAGER, PRODUCT, s.productDeps);
    await upsertCostCenter(MANAGER, { code: 'CC-1', name: 'Centro' }, s.costDeps);
    const productId = s.products.rows[0]?.id ?? '';
    const costCenterId = s.costCenters.rows[0]?.id ?? '';
    const equipment = memoryRepo<never, never>();

    const refs = await getCatalogRefs(
      REQUESTER,
      { productIds: [productId, productId], equipmentIds: [], costCenterIds: [costCenterId] },
      { products: s.products, costCenters: s.costCenters, equipment },
    );

    expect(refs.products.map((p) => p.id)).toEqual([productId]);
    expect(refs.costCenters.map((c) => c.id)).toEqual([costCenterId]);
    expect(refs.equipment).toEqual([]);
  });

  it('no devuelve los inactivos y exige permiso de lectura', async () => {
    const s = setup();
    await upsertProduct(MANAGER, PRODUCT, s.productDeps);
    const productId = s.products.rows[0]?.id ?? '';
    await setProductActive(MANAGER, { id: productId, active: false }, s.productDeps);
    const deps = {
      products: s.products,
      costCenters: s.costCenters,
      equipment: memoryRepo<never, never>(),
    };
    const input = { productIds: [productId], equipmentIds: [], costCenterIds: [] };

    expect((await getCatalogRefs(REQUESTER, input, deps)).products).toEqual([]);
    await expect(getCatalogRefs(NOBODY, input, deps)).rejects.toThrow(ForbiddenError);
  });
});

describe('quien solo corrige líneas (requests.correct_line)', () => {
  it('lee el catálogo activo: busca, lista y resuelve referencias, pero no escribe', async () => {
    const s = setup();
    await upsertProduct(MANAGER, PRODUCT, s.productDeps);
    const productId = s.products.rows[0]?.id ?? '';

    const refs = await getCatalogRefs(
      CORRECTOR,
      { productIds: [productId], equipmentIds: [], costCenterIds: [] },
      { products: s.products, costCenters: s.costCenters, equipment: memoryRepo<never, never>() },
    );
    expect(refs.products.map((p) => p.id)).toEqual([productId]);
    const query = { q: null, status: 'inactive' as const, page: 1, pageSize: 25 };
    await listProducts(CORRECTOR, query, s.productDeps);
    expect(s.products.lastFilter?.status).toBe('active');
    await expect(
      searchProducts(CORRECTOR, { q: 'tor', limit: 5 }, {
        products: { search: () => Promise.resolve([]) },
        stock: NO_STOCK,
      } as unknown as ProductSearchDeps),
    ).resolves.toEqual({ items: [] });
    await expect(upsertProduct(CORRECTOR, PRODUCT, s.productDeps)).rejects.toThrow(ForbiddenError);
  });

  it('getCatalogLabels también le sirve', async () => {
    const s = setup();
    await upsertCostCenter(MANAGER, { code: 'CC-1', name: 'Centro' }, s.costDeps);
    const costCenterId = s.costCenters.rows[0]?.id ?? '';
    const labels = await getCatalogLabels(
      CORRECTOR,
      { equipmentIds: [], costCenterIds: [costCenterId] },
      {
        equipment: memoryRepo<never, never>(),
        costCenters: s.costCenters,
        products: s.products,
      },
    );
    expect(labels.costCenters.map((c) => c.id)).toEqual([costCenterId]);
  });
});

describe('getCatalogLabels', () => {
  it('devuelve equipos y centros de costo por id, activos o no, a quien solo lee solicitudes', async () => {
    const s = setup();
    await upsertCostCenter(MANAGER, { code: 'CC-1', name: 'Centro' }, s.costDeps);
    const costCenterId = s.costCenters.rows[0]?.id ?? '';
    s.costCenters.rows[0] = { ...s.costCenters.rows[0]!, active: false };
    const READER = makeCtx({ permissions: ['requests.read_own'] });

    const labels = await getCatalogLabels(
      READER,
      { equipmentIds: [], costCenterIds: [costCenterId, costCenterId] },
      {
        costCenters: s.costCenters,
        equipment: memoryRepo<never, never>(),
        products: s.products,
      },
    );

    expect(labels.costCenters).toEqual([{ id: costCenterId, code: 'CC-1', name: 'Centro' }]);
    expect(labels.equipment).toEqual([]);
  });

  it('exige algún permiso de solicitudes o de catálogo', async () => {
    const s = setup();
    await expect(
      getCatalogLabels(
        NOBODY,
        { equipmentIds: [], costCenterIds: [] },
        {
          costCenters: s.costCenters,
          equipment: memoryRepo<never, never>(),
          products: s.products,
        },
      ),
    ).rejects.toThrow(ForbiddenError);
  });
});

describe('warehouseExists', () => {
  it('true solo si el repositorio lo encuentra, y exige permiso', async () => {
    const warehouse = { id: 'w1', code: 'PRINCIPAL', name: 'Principal' };
    const found = {
      findDefault: () => Promise.resolve(warehouse),
      findById: () => Promise.resolve(warehouse),
    };
    await expect(warehouseExists(REQUESTER, 'w1', { warehouses: found })).resolves.toBe(true);
    await expect(warehouseExists(REQUESTER, 'w2', { warehouses: NO_WAREHOUSES })).resolves.toBe(
      false,
    );
    await expect(warehouseExists(NOBODY, 'w1', { warehouses: found })).rejects.toThrow(
      ForbiddenError,
    );
  });
});
