// Qué correo sale por cada evento del motor y a quién (E5-H2, plan «Qué sale y a quién»). Puro: no
// toca la base ni el correo. Recibe los eventos que pidió la acción y devuelve los avisos con su
// audiencia; resolver contactos y enviar es del caso de uso.
import type { Permission } from '@/shared/permissions';

/** Evento del motor tal como lo lee el worker (solo lo que los avisos necesitan). */
export interface NotificationEvent {
  readonly id: string;
  readonly type: string;
  readonly stepId: string | null;
  readonly actorUserId: string | null;
  readonly comment: string | null;
  readonly data: Readonly<Record<string, unknown>>;
  readonly createdAt: Date;
}

export const NOTICE_KINDS = [
  'step_pending',
  'no_assignees',
  'approved',
  'rejected',
  'changes_requested',
  'line_corrected',
  'reminder',
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** Permiso de quien recibe el aviso de «paso sin aprobadores». */
export const POLICY_ADMIN_PERMISSION = 'approval_policies.manage' satisfies Permission;

/**
 * Respaldo solo para eventos `step_pending` viejos, sin `data.stepKind`: el nombre que ponía
 * approvals a la reconfirmación (E4-H4). Se repite aquí porque este módulo no depende de approvals
 * (ADR-001); la señal real es `stepKind`.
 */
const LEGACY_RECONFIRMATION_STEP_NAME = 'Reconfirmación';

export type Audience =
  | { readonly type: 'users'; readonly userIds: readonly string[] }
  | { readonly type: 'permission'; readonly permission: typeof POLICY_ADMIN_PERMISSION };

export interface Notice {
  readonly kind: NoticeKind;
  readonly event: NotificationEvent;
  /** Paso o, sin paso, evento: parte de la clave de idempotencia de cada correo. */
  readonly scopeId: string;
  readonly audience: Audience;
  /** En los informativos, quien actuó no recibe el aviso. */
  readonly excludeUserId: string | null;
  /** El paso pendiente es la reconfirmación de una corrección. */
  readonly reconfirmation: boolean;
  /** En «aprobado», el evento de la última firma (quién y con qué comentario). */
  readonly decision: NotificationEvent | null;
  /**
   * Parte extra de la clave de idempotencia. Solo en los recordatorios: la fecha UTC del evento,
   * para que cada día tenga su correo aunque el paso y el usuario sean los mismos (E5-H3).
   */
  readonly keySuffix: string | null;
}

const isString = (value: unknown): value is string => typeof value === 'string';

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(isString) : [];
}

export function planNotifications(input: {
  readonly events: readonly NotificationEvent[];
  readonly requesterId: string;
}): Notice[] {
  const { events, requesterId } = input;
  const reconfirmingSteps = new Set(
    events.flatMap((event) =>
      event.type === 'reconfirmation_requested' && event.stepId ? [event.stepId] : [],
    ),
  );
  const lastSignature = [...events].reverse().find((event) => event.type === 'step_approved');
  const requester: Audience = { type: 'users', userIds: [requesterId] };

  return events.flatMap((event): Notice[] => {
    const base = {
      event,
      scopeId: event.stepId ?? event.id,
      excludeUserId: null,
      decision: null,
      keySuffix: null,
    };
    switch (event.type) {
      case 'step_pending': {
        const assigneeIds = stringList(event.data.assigneeIds);
        const stepKind = event.data.stepKind;
        const reconfirmation =
          stepKind === 'reconfirmation' ||
          (event.stepId !== null && reconfirmingSteps.has(event.stepId)) ||
          (stepKind === undefined && event.data.stepName === LEGACY_RECONFIRMATION_STEP_NAME);
        if (assigneeIds.length === 0) {
          return [
            {
              ...base,
              kind: 'no_assignees',
              audience: { type: 'permission', permission: POLICY_ADMIN_PERMISSION },
              reconfirmation,
            },
          ];
        }
        return [
          {
            ...base,
            kind: 'step_pending',
            audience: { type: 'users', userIds: assigneeIds },
            reconfirmation,
          },
        ];
      }
      case 'approved':
        return [
          {
            ...base,
            scopeId: event.id,
            kind: 'approved',
            audience: requester,
            reconfirmation: false,
            decision: lastSignature ?? null,
          },
        ];
      case 'step_rejected':
        return [
          {
            ...base,
            kind: 'rejected',
            audience: requester,
            reconfirmation: false,
            scopeId: event.id,
          },
        ];
      case 'changes_requested':
        return [
          {
            ...base,
            kind: 'changes_requested',
            audience: requester,
            reconfirmation: false,
            scopeId: event.id,
          },
        ];
      case 'line_corrected':
        return [
          {
            ...base,
            scopeId: event.id,
            kind: 'line_corrected',
            audience: { type: 'users', userIds: stringList(event.data.notifyUserIds) },
            excludeUserId: event.actorUserId,
            reconfirmation: event.data.reconfirmation === true,
          },
        ];
      case 'reminder_sent':
        // Cada recordatorio es un correo propio, a los asignados que aún no deciden (E5-H3).
        return [
          {
            ...base,
            kind: 'reminder',
            audience: { type: 'users', userIds: stringList(event.data.recipientIds) },
            reconfirmation: event.data.stepKind === 'reconfirmation',
            keySuffix: event.createdAt.toISOString().slice(0, 10),
          },
        ];
      default:
        // submitted, resubmitted, cancelled, reconfirmation_requested...: sin correo.
        return [];
    }
  });
}

/** Destinatarios de un aviso: sin repetidos y, en los informativos, sin quien actuó. */
export function recipientsOf(notice: Notice, permissionHolders: readonly string[]): string[] {
  const ids = notice.audience.type === 'users' ? notice.audience.userIds : permissionHolders;
  return [...new Set(ids)].filter((userId) => userId !== notice.excludeUserId);
}

/**
 * Clave de idempotencia de un correo: `{tipo}/{paso o evento}/{usuario}`, y en los recordatorios
 * además `/{fecha UTC}`. Estable entre reintentos del job, así que Resend no duplica lo que ya
 * envió.
 */
export function mailKey(notice: Notice, userId: string): string {
  const key = `${notice.kind}/${notice.scopeId}/${userId}`;
  return notice.keySuffix === null ? key : `${key}/${notice.keySuffix}`;
}
