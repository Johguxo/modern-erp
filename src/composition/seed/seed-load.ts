// Carga para probar rendimiento (E7-H1, `pnpm db:seed --load`): inserta N solicitudes (5,000 por
// omisión) en Genrent demo con un generate_series, como inbox-performance.test.ts. Números
// `CARGA-00001…`, sin tocar la secuencia SOF. Van directo a la tabla (sin casos de uso), así que NO
// tienen instancia de aprobación ni eventos: sirven solo para medir la bandeja y las búsquedas.
// Solo siembra si el tenant todavía no tiene números `CARGA-%`.
import { and, count, eq, inArray, like, sql } from 'drizzle-orm';

import type { AppDatabase } from '@/db';
import { products, requests, tenants, users, warehouses } from '@/db/schema';
import type { Clock } from '@/shared/ports/clock';
import type { Logger } from '@/shared/ports/logger';

import { GENRENT_DEMO, taggedEmail, taggedSlug } from './demo-data';
import { SeedError } from './seed-demo';

export const LOAD_PREFIX = 'CARGA-';
export const DEFAULT_LOAD_COUNT = 5000;

/** Quiénes crean las solicitudes de carga (tienen `requests.create`). */
const LOAD_REQUESTER_KEYS = ['carlos', 'luis', 'jhony'] as const;

export interface SeedLoadDeps {
  readonly db: AppDatabase;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly count?: number;
  /** Pruebas: el mismo sufijo que se usó al sembrar la demo. */
  readonly tag?: string;
}

export type SeedLoadResult =
  { readonly status: 'already_loaded' } | { readonly status: 'loaded'; readonly count: number };

const MISSING_DEMO = 'No existe Genrent (demo). Corre `pnpm db:seed` primero.';

export async function seedLoad(deps: SeedLoadDeps): Promise<SeedLoadResult> {
  const total = deps.count ?? DEFAULT_LOAD_COUNT;
  if (!Number.isInteger(total) || total < 1)
    throw new SeedError('La cantidad de carga debe ser un entero positivo.');
  const { db } = deps;

  const [tenant] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, taggedSlug(GENRENT_DEMO.slug, deps.tag)));
  if (!tenant) throw new SeedError(MISSING_DEMO);
  const tenantId = tenant.id;

  const [existing] = await db
    .select({ n: count() })
    .from(requests)
    .where(and(eq(requests.tenantId, tenantId), like(requests.number, `${LOAD_PREFIX}%`)));
  if ((existing?.n ?? 0) > 0) return { status: 'already_loaded' };

  const emails = LOAD_REQUESTER_KEYS.map((key) => {
    const demo = GENRENT_DEMO.users.find((u) => u.key === key);
    if (!demo) throw new Error(`Falta el usuario ${key}`);
    return taggedEmail(demo.email, deps.tag);
  });
  const requesterRows = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.email, emails));
  const requesterIds = emails.flatMap((email) => {
    const row = requesterRows.find((r) => r.email === email);
    return row ? [row.id] : [];
  });
  if (requesterIds.length !== emails.length) throw new SeedError(MISSING_DEMO);

  const [warehouse] = await db
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.isDefault, true)));
  if (!warehouse) throw new SeedError(MISSING_DEMO);

  const [activeProducts] = await db
    .select({ n: count() })
    .from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.active, true)));
  if ((activeProducts?.n ?? 0) === 0) {
    throw new SeedError('Genrent (demo) no tiene productos activos para armar las líneas.');
  }

  const now = deps.clock.now().toISOString();
  const requesterArray = sql`array[${sql.join(
    requesterIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )}]`;

  await db.transaction(async (tx) => {
    // Ids deterministas por (tenant, g): las líneas los recalculan sin guardar nada aparte.
    await tx.execute(sql`
      insert into requests (
        id, tenant_id, doc_type, number, status, requester_id, cost_center_id, warehouse_id,
        equipment_id, reason, currency, total_amount, submitted_at, approved_at, delivered_at,
        closed_at, created_at, updated_at
      )
      select
        md5(${tenantId}::text || ':carga:' || g)::uuid,
        ${tenantId}::uuid,
        'SOF',
        case when s.status = 'draft' then null
             else ${LOAD_PREFIX}::text || lpad(g::text, greatest(5, length(g::text)), '0') end,
        s.status,
        (${requesterArray})[1 + g % ${requesterIds.length}],
        (select id from cost_centers where tenant_id = ${tenantId}::uuid order by code limit 1 offset g % 3),
        ${warehouse.id}::uuid,
        case when g % 2 = 0
             then (select id from equipment where tenant_id = ${tenantId}::uuid order by code limit 1 offset g % 5)
             else null end,
        'Solicitud de carga ' || g,
        'PEN',
        0,
        case when s.status = 'draft' then null else s.ts end,
        case when s.status in ('approved', 'delivered') then s.ts else null end,
        case when s.status = 'delivered' then s.ts else null end,
        case when s.status = 'rejected' then s.ts else null end,
        s.ts,
        s.ts
      from generate_series(1, ${total}) as g
      cross join lateral (
        select
          (array['draft','in_approval','approved','rejected','delivered','changes_requested'])[1 + g % 6] as status,
          ${now}::timestamptz - (g * interval '28 minutes') as ts
      ) as s
    `);

    // De 1 a 3 líneas por solicitud, con producto, cantidad y precio del catálogo.
    await tx.execute(sql`
      insert into request_lines (
        tenant_id, request_id, line_no, product_id, product_code_snapshot, description_snapshot,
        unit_snapshot, equipment_id, quantity, unit_price, subtotal
      )
      select
        ${tenantId}::uuid,
        md5(${tenantId}::text || ':carga:' || g)::uuid,
        l,
        p.id,
        p.code,
        p.name,
        p.unit,
        null,
        q.quantity,
        coalesce(p.reference_price, 0),
        round(q.quantity * coalesce(p.reference_price, 0), 2)
      from generate_series(1, ${total}) as g
      cross join lateral generate_series(1, 1 + g % 3) as l
      cross join lateral (select 1 + (g + l) % 5 as quantity) as q
      cross join lateral (
        select id, code, name, unit, reference_price
        from products
        where tenant_id = ${tenantId}::uuid and active
        order by code
        limit 1 offset (g + l) % (select count(*) from products where tenant_id = ${tenantId}::uuid and active)
      ) as p
    `);

    await tx.execute(sql`
      update requests r
      set total_amount = (
        select coalesce(sum(l.subtotal), 0) from request_lines l where l.request_id = r.id
      )
      where r.tenant_id = ${tenantId}::uuid
        and r.id in (select md5(${tenantId}::text || ':carga:' || g)::uuid from generate_series(1, ${total}) as g)
    `);
  });

  deps.logger.info({ tenantId, count: total }, 'seed: carga de solicitudes lista');
  return { status: 'loaded', count: total };
}
