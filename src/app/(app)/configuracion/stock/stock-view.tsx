'use client';

// /configuracion/stock (E6-H2): saldo actual de todos los productos del catálogo en el almacén por
// defecto, con búsqueda y paginación. «—» es un producto sin saldo registrado (no es cero).
import type { ColumnDef } from '@tanstack/react-table';

import { DataTable } from '@/ui/base/data-table';
import { EmptyState } from '@/ui/base/empty-state';
import { PageHeader } from '@/ui/base/page-header';
import { StatusBadge } from '@/ui/base/status-badge';
import { formatQuantity, isNegativeQuantity } from '@/ui/format/quantity';
import { cn } from '@/ui/lib/utils';
import { messages } from '@/ui/messages/es-PE';

import { CatalogFilters } from '../_catalog/catalog-filters';
import { pageCountOf } from '../_catalog/list-params';

import { StockImportDialog } from './import-dialog';
import type { StockParams } from './stock-params';

const t = messages.stock;

export interface StockRow {
  id: string;
  code: string;
  name: string;
  unit: string;
  active: boolean;
  stock: string | null;
}

const columns: ColumnDef<StockRow, unknown>[] = [
  {
    id: 'code',
    header: t.columns.code,
    cell: ({ row }) => <span className="font-medium whitespace-nowrap">{row.original.code}</span>,
  },
  {
    id: 'name',
    header: t.columns.name,
    cell: ({ row }) => (
      <span className="inline-flex flex-wrap items-center gap-2">
        {row.original.name}
        {row.original.active ? null : <StatusBadge status="catalog_inactive" />}
      </span>
    ),
  },
  { id: 'unit', header: t.columns.unit, cell: ({ row }) => row.original.unit },
  {
    id: 'stock',
    header: () => <div className="text-right">{t.columns.stock}</div>,
    cell: ({ row }) => {
      const { stock } = row.original;
      return (
        <div
          className={cn(
            'text-right whitespace-nowrap tabular-nums',
            stock !== null && isNegativeQuantity(stock) && 'text-destructive',
          )}
        >
          {stock === null ? t.noStock : formatQuantity(stock)}
        </div>
      );
    },
  },
];

export function StockView({
  items,
  total,
  params,
  readOnly,
}: {
  items: readonly StockRow[];
  total: number;
  params: StockParams;
  readOnly: boolean;
}) {
  const showEmpty = total === 0 && params.q === null;
  return (
    <>
      <PageHeader
        title={t.title}
        description={t.description}
        actions={showEmpty ? null : <StockImportDialog readOnly={readOnly} />}
      />
      {showEmpty ? (
        <EmptyState title={t.emptyTitle} description={t.emptyDescription} />
      ) : (
        <>
          <CatalogFilters params={{ q: params.q, status: 'all' }} hideStatus />
          <DataTable
            columns={columns}
            data={[...items]}
            page={params.page}
            pageCount={pageCountOf(total, params.pageSize)}
            emptyState={
              <EmptyState
                className="rounded-none border-0"
                title={messages.stock.noResultsTitle}
                description={t.noResultsDescription}
              />
            }
          />
        </>
      )}
    </>
  );
}
