// Recordatorios de pasos pendientes (E5-H3, flujo §6). Puro: sin base de datos ni reloj propio.
// Un paso `pending` recibe su primer recordatorio cuando lleva `reminder_hours` esperando y, desde
// entonces, uno por día como máximo. Los días se cuentan por franja horaria para que la hora de
// ejecución del cron no se corra un poco cada día.

/** Rango válido de `reminder_hours` en la política (1 hora a 30 días). */
export const MIN_REMINDER_HOURS = 1;
export const MAX_REMINDER_HOURS = 720;

/** Horas mínimas entre dos recordatorios del mismo paso. */
export const REMINDER_REPEAT_HOURS = 24;

const HOUR_MS = 3_600_000;
const INTEGER_TEXT = /^\d{1,4}$/;

/**
 * `reminder_hours` de los ajustes de la política: entero de 1 a 720, como número o como texto.
 * Si falta o no sirve, vale `fallback` (REMINDER_HOURS del entorno).
 */
export function reminderHoursOf(settings: unknown, fallback: number): number {
  const raw =
    typeof settings === 'object' && settings !== null && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).reminder_hours
      : undefined;
  const value =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && INTEGER_TEXT.test(raw.trim())
        ? Number(raw.trim())
        : Number.NaN;
  return Number.isInteger(value) && value >= MIN_REMINDER_HOURS && value <= MAX_REMINDER_HOURS
    ? value
    : fallback;
}

/** Número de hora (UTC) desde el epoch: dos instantes de la misma hora dan el mismo número. */
export function hourSlot(date: Date): number {
  return Math.floor(date.getTime() / HOUR_MS);
}

export interface ReminderTiming {
  readonly now: Date;
  readonly pendingSince: Date;
  /** Fecha del último `reminder_sent` del paso; null si nunca se le envió uno. */
  readonly lastReminderAt: Date | null;
  readonly reminderHours: number;
}

/**
 * El primero sale cuando `now - pendingSince >= reminderHours` (inclusivo). Los siguientes,
 * cuando `hourSlot(now) - hourSlot(último) >= 24`.
 */
export function isReminderDue(timing: ReminderTiming): boolean {
  const { now, pendingSince, lastReminderAt, reminderHours } = timing;
  if (lastReminderAt === null) {
    return now.getTime() - pendingSince.getTime() >= reminderHours * HOUR_MS;
  }
  return hourSlot(now) - hourSlot(lastReminderAt) >= REMINDER_REPEAT_HOURS;
}

/** Un paso `pending` con lo necesario para decidir si toca recordarle a sus asignados. */
export interface ReminderCandidate {
  readonly stepId: string;
  readonly requestId: string;
  readonly instanceId: string;
  readonly stepName: string;
  readonly stepKind: 'normal' | 'reconfirmation';
  readonly pendingSince: Date;
  /** `approval_policies.settings` de la política de la instancia (jsonb sin validar). */
  readonly settings: unknown;
  readonly lastReminderAt: Date | null;
  /** Asignados con usuario activo que aún no deciden. */
  readonly recipientIds: readonly string[];
}

export interface DueReminder {
  readonly stepId: string;
  readonly requestId: string;
  readonly instanceId: string;
  readonly stepName: string;
  readonly stepKind: 'normal' | 'reconfirmation';
  readonly pendingSince: Date;
  readonly recipientIds: readonly string[];
  readonly reminderHours: number;
  /** Franja horaria (`hourSlot`) en que se registra el recordatorio. */
  readonly slot: number;
}

export interface DueReminders {
  readonly due: readonly DueReminder[];
  /** Pasos vencidos sin destinatarios activos: no reciben recordatorio (el caso de uso lo registra). */
  readonly withoutRecipients: readonly ReminderCandidate[];
}

/** Los candidatos a los que les toca recordatorio ahora; los vencidos sin destinatarios aparte. */
export function dueReminders(
  candidates: readonly ReminderCandidate[],
  options: { readonly now: Date; readonly defaultHours: number },
): DueReminders {
  const due: DueReminder[] = [];
  const withoutRecipients: ReminderCandidate[] = [];
  for (const candidate of candidates) {
    const reminderHours = reminderHoursOf(candidate.settings, options.defaultHours);
    const isDue = isReminderDue({
      now: options.now,
      pendingSince: candidate.pendingSince,
      lastReminderAt: candidate.lastReminderAt,
      reminderHours,
    });
    if (!isDue) continue;
    if (candidate.recipientIds.length === 0) {
      withoutRecipients.push(candidate);
      continue;
    }
    due.push({
      stepId: candidate.stepId,
      requestId: candidate.requestId,
      instanceId: candidate.instanceId,
      stepName: candidate.stepName,
      stepKind: candidate.stepKind,
      pendingSince: candidate.pendingSince,
      recipientIds: candidate.recipientIds,
      reminderHours,
      slot: hourSlot(options.now),
    });
  }
  return { due, withoutRecipients };
}
