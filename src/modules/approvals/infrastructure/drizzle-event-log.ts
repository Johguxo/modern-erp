// Eventos de aprobación del tenant activo (E4-H2): solo insert (CLAUDE.md regla 7; grants de 0018 y
// políticas append-only). `created_at` usa clock_timestamp() para que los eventos de una misma
// transacción conserven su orden (now() devuelve la hora de inicio de la transacción).
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import type { DbExecutor } from '@/db';
import { approvalEvents } from '@/db/schema';

import type { ApprovalEventLog, StoredApprovalEvent } from '../application/ports';
import { APPROVAL_EVENT_TYPES, type ApprovalEventType } from '../domain/approval-instance';

export function createDrizzleEventLog(db: DbExecutor): ApprovalEventLog {
  return {
    async append(tenantId, event) {
      const [row] = await db
        .insert(approvalEvents)
        .values({
          tenantId,
          requestId: event.requestId,
          instanceId: event.instanceId,
          stepId: event.stepId,
          type: event.type,
          actorType: event.actorUserId === null ? 'system' : 'user',
          actorUserId: event.actorUserId,
          comment: event.comment,
          data: { ...event.data },
          createdAt: sql`clock_timestamp()`,
        })
        .returning({ id: approvalEvents.id });
      if (!row) throw new Error('approval event insert returned no row');
      return { id: row.id };
    },
    async eventsOf(tenantId, requestId, ids) {
      if (ids.length === 0) return [];
      const rows = await db
        .select()
        .from(approvalEvents)
        .where(
          and(
            eq(approvalEvents.tenantId, tenantId),
            eq(approvalEvents.requestId, requestId),
            inArray(approvalEvents.id, [...ids]),
          ),
        )
        .orderBy(asc(approvalEvents.createdAt), asc(approvalEvents.id));
      return rows.flatMap((row): StoredApprovalEvent[] =>
        isEventType(row.type)
          ? [
              {
                id: row.id,
                requestId: row.requestId,
                instanceId: row.instanceId,
                stepId: row.stepId,
                type: row.type,
                actorUserId: row.actorUserId,
                comment: row.comment,
                data: isRecord(row.data) ? row.data : {},
                createdAt: row.createdAt,
              },
            ]
          : [],
      );
    },
  };
}

function isEventType(value: string): value is ApprovalEventType {
  return (APPROVAL_EVENT_TYPES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
