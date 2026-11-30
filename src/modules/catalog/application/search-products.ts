// Búsqueda de productos para el selector del SOF: solo activos, por código o nombre. Cada resultado
// trae el stock del almacén por defecto, que catalog no conoce: lo lee por el puerto StockReader
// (E6-H1) que implementa inventory.
// Con `q` vacío no es un error: devuelve los primeros productos activos del tenant (por nombre y
// código), hasta el límite. Sirve para abrir el combobox (E2-H2, E3-H2) antes de que se escriba.
import type { Ctx } from '@/shared/context';

import { SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT } from '../domain/search';

import { requireCatalogRead } from './master-data';
import type { ProductSearchDeps, ProductSearchResult } from './ports';

export async function searchProducts(
  ctx: Ctx,
  input: { readonly q: string; readonly limit?: number | undefined },
  deps: ProductSearchDeps,
): Promise<{ items: ProductSearchResult[] }> {
  requireCatalogRead(ctx);
  const limit = Math.min(Math.max(input.limit ?? SEARCH_DEFAULT_LIMIT, 1), SEARCH_MAX_LIMIT);
  const items = await deps.products.search(ctx.tenantId, input.q.trim(), limit);
  const stock =
    items.length === 0
      ? new Map<string, string>()
      : await deps.stock.levels(
          ctx,
          items.map((item) => item.id),
        );
  return { items: items.map((item) => ({ ...item, stock: stock.get(item.id) ?? null })) };
}
