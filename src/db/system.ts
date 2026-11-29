// Transacción de los jobs de sistema (ADR-011): solo para el worker. Vive aparte de @/db para que
// src/app no pueda importarla (regla `WORKER_ONLY` de import-boundaries).
import { sql, type SQL } from 'drizzle-orm';

import { getDb, type AppDatabase, type DbTransaction } from './client';
import { assertUuid } from './with-tenant';

/** Lo mínimo del contexto de sistema (jobs sin usuario, ADR-011): solo el tenant. */
export interface SystemScope {
  readonly tenantId: string;
}

export function systemSettingsQuery(scope: SystemScope): SQL {
  assertUuid('tenantId', scope.tenantId);
  return sql`select set_config('app.tenant_id', ${scope.tenantId}, true)`;
}

/** Igual que withSystemTenant, sobre una conexión dada (pruebas). */
export async function runWithSystemTenant<T>(
  database: AppDatabase,
  scope: SystemScope,
  fn: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  const settings = systemSettingsQuery(scope);
  return database.transaction(async (tx) => {
    await tx.execute(settings);
    return fn(tx);
  });
}

/**
 * Transacción de un job de sistema (recordatorios, ADR-011): rol app_user con solo `app.tenant_id`
 * fijado; `app.user_id` queda sin valor. RLS sigue limitando todo a ese tenant.
 */
export function withSystemTenant<T>(
  ctx: SystemScope,
  fn: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  return runWithSystemTenant(getDb(), ctx, fn);
}
