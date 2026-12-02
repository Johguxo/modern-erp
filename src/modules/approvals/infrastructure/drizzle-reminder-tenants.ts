// Tenants con pasos pendientes que podrían necesitar recordatorio (E5-H3). Lectura entre tenants
// con la conexión dueño (ADR-004 §8, caso acotado de ADR-011): solo ids, sin datos de negocio, y
// solo la usa el worker. Lo que sigue (eventos, correos) corre con withSystemTenant y RLS.
import { and, eq, isNotNull, lte } from 'drizzle-orm';

import type { DbExecutor } from '@/db';
import { approvalInstances, approvalSteps, tenants } from '@/db/schema';

export type ReminderTenantLister = (olderThan: Date) => Promise<readonly string[]>;

/**
 * Ids de los tenants activos con algún paso `pending` de una ronda en curso desde `olderThan` o
 * antes. Quien llama pasa `now - 1 h` (el mínimo de `reminder_hours`); el cálculo fino es por
 * tenant.
 */
export function createReminderTenantLister(db: DbExecutor): ReminderTenantLister {
  return async (olderThan) => {
    const rows = await db
      .selectDistinct({ tenantId: approvalSteps.tenantId })
      .from(approvalSteps)
      .innerJoin(approvalInstances, eq(approvalInstances.id, approvalSteps.instanceId))
      .innerJoin(tenants, eq(tenants.id, approvalSteps.tenantId))
      .where(
        and(
          eq(tenants.status, 'active'),
          eq(approvalSteps.status, 'pending'),
          eq(approvalInstances.status, 'in_progress'),
          isNotNull(approvalSteps.pendingSince),
          lte(approvalSteps.pendingSince, olderThan),
        ),
      );
    return rows.map((row) => row.tenantId);
  };
}
