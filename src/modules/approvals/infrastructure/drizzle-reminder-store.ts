// Lecturas de los recordatorios (E5-H3) con la transacción de withSystemTenant: RLS limita todo al
// tenant fijado y cada consulta filtra además por tenantId. Los asignados activos salen del
// directorio de identity (membresía y usuario activos): approvals no toca esas tablas.
import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';

import type { DbExecutor } from '@/db';
import {
  approvalEvents,
  approvalInstances,
  approvalPolicies,
  approvalStepAssignees,
  approvalSteps,
} from '@/db/schema';
import { createActiveMembersFor } from '@/modules/identity';

import type { ReminderStore } from '../application/ports';
import type { ReminderCandidate } from '../domain/reminders';

export function createDrizzleReminderStore(db: DbExecutor): ReminderStore {
  const activeMembers = createActiveMembersFor(db);
  return {
    async tryLock(tenantId) {
      const rows = await db.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtext('approvals.reminders:' || ${tenantId}::text)) as locked`,
      );
      return rows[0]?.locked === true;
    },

    async candidates(tenantId, { olderThan, limit }) {
      const steps = await db
        .select({
          stepId: approvalSteps.id,
          requestId: approvalSteps.requestId,
          instanceId: approvalSteps.instanceId,
          stepName: approvalSteps.name,
          stepKind: approvalSteps.kind,
          pendingSince: approvalSteps.pendingSince,
          settings: approvalPolicies.settings,
        })
        .from(approvalSteps)
        .innerJoin(
          approvalInstances,
          and(
            eq(approvalInstances.id, approvalSteps.instanceId),
            eq(approvalInstances.tenantId, tenantId),
          ),
        )
        .innerJoin(
          approvalPolicies,
          and(
            eq(approvalPolicies.id, approvalInstances.policyId),
            eq(approvalPolicies.tenantId, tenantId),
          ),
        )
        .where(
          and(
            eq(approvalSteps.tenantId, tenantId),
            eq(approvalSteps.status, 'pending'),
            eq(approvalInstances.status, 'in_progress'),
            isNotNull(approvalSteps.pendingSince),
            lte(approvalSteps.pendingSince, olderThan),
          ),
        )
        .orderBy(asc(approvalSteps.pendingSince), asc(approvalSteps.id))
        .limit(limit);
      if (steps.length === 0) return [];
      const stepIds = steps.map((step) => step.stepId);

      const lastRows = await db
        .select({
          stepId: approvalEvents.stepId,
          lastAt: sql<Date>`max(${approvalEvents.createdAt})`.mapWith(approvalEvents.createdAt),
        })
        .from(approvalEvents)
        .where(
          and(
            eq(approvalEvents.tenantId, tenantId),
            eq(approvalEvents.type, 'reminder_sent'),
            inArray(approvalEvents.stepId, stepIds),
          ),
        )
        .groupBy(approvalEvents.stepId);
      const lastByStep = new Map<string, Date>();
      for (const row of lastRows) if (row.stepId) lastByStep.set(row.stepId, row.lastAt);

      const assigneeRows = await db
        .select({ stepId: approvalStepAssignees.stepId, userId: approvalStepAssignees.userId })
        .from(approvalStepAssignees)
        .where(
          and(
            eq(approvalStepAssignees.tenantId, tenantId),
            inArray(approvalStepAssignees.stepId, stepIds),
            isNull(approvalStepAssignees.decision),
            isNotNull(approvalStepAssignees.userId),
          ),
        )
        .orderBy(asc(approvalStepAssignees.createdAt), asc(approvalStepAssignees.id));
      const active = new Set((await activeMembers(tenantId)).map((member) => member.userId));
      const recipientsByStep = new Map<string, string[]>();
      for (const row of assigneeRows) {
        if (!row.userId || !active.has(row.userId)) continue;
        const list = recipientsByStep.get(row.stepId) ?? [];
        list.push(row.userId);
        recipientsByStep.set(row.stepId, list);
      }

      return steps.flatMap((step): ReminderCandidate[] =>
        step.pendingSince === null
          ? []
          : [
              {
                stepId: step.stepId,
                requestId: step.requestId,
                instanceId: step.instanceId,
                stepName: step.stepName,
                // El check de la tabla garantiza uno de los dos valores.
                stepKind: step.stepKind === 'reconfirmation' ? 'reconfirmation' : 'normal',
                pendingSince: step.pendingSince,
                settings: step.settings,
                lastReminderAt: lastByStep.get(step.stepId) ?? null,
                recipientIds: recipientsByStep.get(step.stepId) ?? [],
              },
            ],
      );
    },
  };
}
