// Módulo inventory (docs/dominio/modelo-datos.md): saldo por almacén y producto y libro de
// movimientos. RLS según ADR-004; grants en 0026 (movimientos solo insert; saldo sin DELETE y con
// UPDATE solo de cantidad). La FK a products/warehouses no mira el tenant: el caso de uso lo valida.
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { products, warehouses } from './catalog';
import { tenants, users } from './identity';
import { requestLines, requests } from './requests';
import { appendOnlyPolicies, tenantIsolation } from './rls';

const tenantIdColumn = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

/** Saldo actual; puede quedar negativo (flujo §5). Lo escribe solo `recordMovement` (upsert atómico). */
export const stockLevels = pgTable(
  'stock_levels',
  {
    tenantId: tenantIdColumn(),
    warehouseId: uuid()
      .notNull()
      .references(() => warehouses.id),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'stock_levels_pkey',
      columns: [t.tenantId, t.warehouseId, t.productId],
    }),
    // Para la FK de producto (el borrado de productos no se usa, pero el índice evita escaneos).
    index('stock_levels_product_idx').on(t.productId),
    tenantIsolation(t.tenantId),
  ],
);

/** Libro de movimientos: solo insert (CLAUDE.md regla 7). `quantity` lleva signo. */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    warehouseId: uuid()
      .notNull()
      .references(() => warehouses.id),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    type: text().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    requestId: uuid().references(() => requests.id),
    requestLineId: uuid().references(() => requestLines.id),
    actorUserId: uuid()
      .notNull()
      .references(() => users.id),
    note: text(),
    idempotencyKey: text(),
    createdAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    // Kárdex de un producto en un almacén.
    index('stock_movements_kardex_idx').on(t.tenantId, t.warehouseId, t.productId, t.createdAt),
    index('stock_movements_request_idx')
      .on(t.tenantId, t.requestId)
      .where(sql`${t.requestId} is not null`),
    index('stock_movements_request_line_idx')
      .on(t.requestLineId)
      .where(sql`${t.requestLineId} is not null`),
    uniqueIndex('stock_movements_idempotency_key')
      .on(t.tenantId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    check(
      'stock_movements_type_check',
      sql`${t.type} in ('initial','delivery_out','adjustment','receipt')`,
    ),
    check('stock_movements_quantity_nonzero', sql`${t.quantity} <> 0`),
    check(
      'stock_movements_sign_check',
      sql`(${t.type} in ('initial','receipt') and ${t.quantity} > 0) or (${t.type} = 'delivery_out' and ${t.quantity} < 0) or ${t.type} = 'adjustment'`,
    ),
    check(
      'stock_movements_delivery_refs_check',
      sql`${t.type} <> 'delivery_out' or (${t.requestId} is not null and ${t.requestLineId} is not null)`,
    ),
    check('stock_movements_note_check', sql`char_length(${t.note}) <= 500`),
    check('stock_movements_key_check', sql`char_length(${t.idempotencyKey}) <= 120`),
    ...appendOnlyPolicies(t.tenantId, 'stock_movements'),
  ],
);
