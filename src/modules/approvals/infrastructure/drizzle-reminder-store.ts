// Lecturas de los recordatorios (E5-H3) con la transacción de withSystemTenant: RLS limita todo al
// tenant fijado y cada consulta filtra además por tenantId. Los asignados activos salen del
// directorio de identity (membresía y usuario activos): approvals no toca esas tablas.
import { and, asc, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';

import type { DbExecutor } from '@/db';
import {
  approvalInstances,
  approvalPolicies,
  approvalStepAssignees,
  approvalSteps,
} from '@/db/schema';
import { createActiveMembersFor } from '@/modules/identity';

import type { ReminderStore } from '../application/ports';
import {
  hourSlot,
  MAX_REMINDER_HOURS,
  MIN_REMINDER_HOURS,
  REMINDER_REPEAT_HOURS,
  type ReminderCandidate,
} from '../domain/reminders';

/** Inicio de la franja horaria (UTC): `hourSlot` de ese instante da la misma franja. */
const slotStart = (slot: number | null): Date | null =>
  slot === null ? null : new Date(slot * 3_600_000);

/**
 * Pasos que ya les toca recordatorio, filtrados en SQL antes del `limit`: si el límite cortara
 * antes, los pasos antiguos ya recordados taparían a los nuevos vencidos (inanición). Replica
 * `isReminderDue` y `reminderHoursOf` del dominio, que siguen siendo la regla de verdad (una
 * prueba de integración confirma que coinciden):
 * - horas: `reminder_hours` de la política (número entero o texto de dígitos, de 1 a 720); si no
 *   sirve, `defaultHours`;
 * - sin recordatorio previo: `pending_since <= now - horas`;
 * - con recordatorio previo: `franja(now) - franja(último) >= 24`;
 * - sin al menos un asignado pendiente con usuario, no hay a quién recordar.
 * La franja del último recordatorio sale de una sola fuente: el `data.slot` que se guardó (la hora
 * del reloj del job), con `created_at` como respaldo si falta. Así el cálculo no depende de si
 * el reloj del job y el de la base difieren. Incluir `request_id` en el lateral permite usar el
 * índice (tenant_id, request_id, created_at) de `approval_events`.
 */
function dueStepsQuery(args: {
  tenantId: string;
  now: Date;
  defaultHours: number;
  olderThan: Date;
  limit: number;
}): SQL {
  const { tenantId, now, defaultHours, olderThan, limit } = args;
  return sql`
    select s.id as step_id, last.last_slot::int as last_slot
    from approval_steps s
    join approval_instances i on i.id = s.instance_id and i.tenant_id = ${tenantId}::uuid
    join approval_policies p on p.id = i.policy_id and p.tenant_id = ${tenantId}::uuid
    left join lateral (
      select max(coalesce(
        case when e.data->>'slot' ~ '^[0-9]{1,9}$' then (e.data->>'slot')::bigint end,
        floor(extract(epoch from e.created_at) / 3600)::bigint
      )) as last_slot
      from approval_events e
      where e.tenant_id = ${tenantId}::uuid
        and e.request_id = s.request_id
        and e.step_id = s.id
        and e.type = 'reminder_sent'
    ) last on true
    cross join lateral (
      select case jsonb_typeof(p.settings->'reminder_hours')
        when 'number' then
          case when (p.settings->'reminder_hours')::numeric
                      = floor((p.settings->'reminder_hours')::numeric)
                 and (p.settings->'reminder_hours')::numeric
                      between ${MIN_REMINDER_HOURS} and ${MAX_REMINDER_HOURS}
            then ((p.settings->'reminder_hours')::numeric)::int
            else ${defaultHours}::int end
        when 'string' then
          case when btrim(p.settings->>'reminder_hours') ~ '^[0-9]{1,4}$'
                 and (case when btrim(p.settings->>'reminder_hours') ~ '^[0-9]{1,4}$'
                        then btrim(p.settings->>'reminder_hours')::int end)
                      between ${MIN_REMINDER_HOURS} and ${MAX_REMINDER_HOURS}
            then btrim(p.settings->>'reminder_hours')::int
            else ${defaultHours}::int end
        else ${defaultHours}::int
      end as hours
    ) h
    where s.tenant_id = ${tenantId}::uuid
      and s.status = 'pending'
      and i.status = 'in_progress'
      and s.pending_since is not null
      and s.pending_since <= ${olderThan.toISOString()}::timestamptz
      and (
        (last.last_slot is null
          and s.pending_since <= ${now.toISOString()}::timestamptz - h.hours * interval '1 hour')
        or (last.last_slot is not null
          and ${hourSlot(now)}::bigint - last.last_slot >= ${REMINDER_REPEAT_HOURS})
      )
      and exists (
        select 1 from approval_step_assignees a
        where a.tenant_id = ${tenantId}::uuid
          and a.step_id = s.id
          and a.decision is null
          and a.user_id is not null
      )
    order by s.pending_since asc, s.id asc
    limit ${limit}
  `;
}

export function createDrizzleReminderStore(db: DbExecutor): ReminderStore {
  const activeMembers = createActiveMembersFor(db);
  return {
    async tryLock(tenantId) {
      const rows = await db.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtext('approvals.reminders:' || ${tenantId}::text)) as locked`,
      );
      return rows[0]?.locked === true;
    },

    async candidates(tenantId, { now, defaultHours, olderThan, limit }) {
      const dueRows = await db.execute<{ step_id: string; last_slot: number | null }>(
        dueStepsQuery({ tenantId, now, defaultHours, olderThan, limit }),
      );
      if (dueRows.length === 0) return [];
      const stepIds = dueRows.map((row) => row.step_id);
      const lastSlotByStep = new Map(dueRows.map((row) => [row.step_id, row.last_slot]));

      const found = await db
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
        .where(and(eq(approvalSteps.tenantId, tenantId), inArray(approvalSteps.id, stepIds)));
      // El orden de la consulta de vencidos (más antiguos primero) se conserva.
      const byId = new Map(found.map((step) => [step.stepId, step]));
      const steps = stepIds.flatMap((id) => {
        const step = byId.get(id);
        return step ? [step] : [];
      });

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
                lastReminderAt: slotStart(lastSlotByStep.get(step.stepId) ?? null),
                recipientIds: recipientsByStep.get(step.stepId) ?? [],
              },
            ],
      );
    },
  };
}
