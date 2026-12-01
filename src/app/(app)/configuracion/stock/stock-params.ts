// Parámetros de la tabla de stock (?q=&page=), validados con el contrato de listStock; si no son
// válidos se usan los valores por defecto (nunca un 500 por una URL rara).
import { listStockContract } from '@/modules/inventory/contracts';

import { CATALOG_PAGE_SIZE } from '../_catalog/list-params';

export interface StockParams {
  readonly q: string | null;
  readonly page: number;
  readonly pageSize: number;
}

const DEFAULTS: StockParams = { q: null, page: 1, pageSize: CATALOG_PAGE_SIZE };

type RawSearchParams = Readonly<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

export function parseStockParams(searchParams: RawSearchParams): StockParams {
  const parsed = listStockContract.inputSchema.safeParse({
    q: first(searchParams.q),
    page: first(searchParams.page),
    pageSize: CATALOG_PAGE_SIZE,
  });
  return parsed.success ? { ...parsed.data, pageSize: CATALOG_PAGE_SIZE } : DEFAULTS;
}
