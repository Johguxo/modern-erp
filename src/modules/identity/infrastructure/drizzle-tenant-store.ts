// Bloqueos por tenant y nombre de la empresa (E1-H3). app_user no puede bloquear tenants ni
// subscriptions con FOR UPDATE: se usa pg_advisory_xact_lock, que se libera al terminar la
// transacción. Las claves son `seats:<tenant>` (cupos) y `admins:<tenant>` (último admin).
import { eq, sql } from 'drizzle-orm';

import type { DbExecutor } from '@/db';
import { tenants, tenantSettings } from '@/db/schema';
import { NotFoundError } from '@/shared/errors';

import type { TenantDirectory, TenantLocks } from '../application/user-admin-ports';
import { parseBrand } from '../domain/company-brand';

export function createDrizzleTenantLocks(db: DbExecutor): TenantLocks {
  return {
    async seats(tenantId) {
      await db.execute(sql`select pg_advisory_xact_lock(hashtext('seats:' || ${tenantId}))`);
    },
    async admins(tenantId) {
      await db.execute(sql`select pg_advisory_xact_lock(hashtext('admins:' || ${tenantId}))`);
    },
  };
}

/** `logoUrlOf` arma la URL pública del logo (bucket `brand-assets`); sin él, los correos no llevan logo. */
export function createDrizzleTenantDirectory(
  db: DbExecutor,
  logoUrlOf?: (tenantId: string, key: string) => string,
): TenantDirectory {
  return {
    async tenantBrand(tenantId) {
      const [row] = await db
        .select({ name: tenants.name, brand: tenantSettings.brand })
        .from(tenants)
        .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
        .where(eq(tenants.id, tenantId))
        .limit(1);
      if (!row) throw new NotFoundError({ message: 'Tenant not found' });
      const brand = parseBrand(row.brand);
      return {
        displayName: brand.displayName ?? row.name,
        primaryColor: brand.primaryColor ?? null,
        logoUrl: brand.logoPath && logoUrlOf ? logoUrlOf(tenantId, brand.logoPath) : null,
      };
    },
    async tenantName(tenantId) {
      const [row] = await db
        .select({ name: tenants.name })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);
      if (!row) throw new NotFoundError({ message: 'Tenant not found' });
      return row.name;
    },
    async tenantTimezone(tenantId) {
      const [row] = await db
        .select({ timezone: tenantSettings.timezone })
        .from(tenantSettings)
        .where(eq(tenantSettings.tenantId, tenantId))
        .limit(1);
      if (!row) throw new NotFoundError({ message: 'Tenant settings not found' });
      return row.timezone;
    },
  };
}
