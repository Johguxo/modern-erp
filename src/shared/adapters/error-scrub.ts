// Depuración de los eventos antes de salir del proceso (ADR-014). Puro y sin red: lo usa
// `beforeSend` del adaptador de Sentry y se prueba por sí solo. Regla: lo que no esté en la lista
// de lo permitido no se envía (sin usuario, sin breadcrumbs, sin variables locales, sin query).
import type { ErrorEvent, Event, EventHint, Exception, StackFrame } from '@sentry/node';

import { isDomainError } from '../errors';

export const REDACTED = '[redacted]';
const MIN_SECRET_LENGTH = 8;
const MAX_DEPTH = 6;
const MAX_CAUSE_DEPTH = 8;

/** Claves cuyo valor nunca sale, sea cual sea su contenido. */
const SENSITIVE_KEY =
  /pass(word|wd)?|secret|token|authorization|cookie|api[-_]?key|credential|session|dsn|private[-_]?key|e-?mail|correo/i;

/** Variables de entorno cuyo valor es un secreto literal que no debe aparecer en ningún texto. */
const SECRET_ENV_KEY = /(SECRET|KEY|TOKEN|PASSWORD|DSN|DATABASE_URL)/i;

/** Decodifica la cuenta de servicio (base64 a JSON) y agrega su clave privada. Nunca lanza. */
function addServiceAccountSecrets(base64: string, found: Set<string>): void {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(base64, 'base64').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return;
    for (const field of ['private_key', 'private_key_id']) {
      const value = (parsed as Record<string, unknown>)[field];
      if (typeof value === 'string' && value.length >= MIN_SECRET_LENGTH) found.add(value);
    }
  } catch {
    // No es base64 de un JSON válido: ya quedó el valor completo.
  }
}

/**
 * Valores secretos del entorno (y la contraseña de las URL de base de datos), para redactarlos si
 * aparecen literalmente en un mensaje de error.
 */
export function collectSecrets(source: Readonly<Record<string, unknown>>): string[] {
  const found = new Set<string>();
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string' || !SECRET_ENV_KEY.test(key)) continue;
    if (value.length >= MIN_SECRET_LENGTH) found.add(value);
    if (key === 'GCP_SERVICE_ACCOUNT_KEY_B64') addServiceAccountSecrets(value, found);
    if (/^postgres(ql)?:\/\//i.test(value)) {
      try {
        const password = decodeURIComponent(new URL(value).password);
        if (password.length >= MIN_SECRET_LENGTH) found.add(password);
      } catch {
        // URL inválida: ya quedó el valor completo.
      }
    }
  }
  return [...found].sort((a, b) => b.length - a.length);
}

const PEM = /-----BEGIN [A-Z ]+-----[\s\S]*?(?:-----END [A-Z ]+-----|$)/g;
const JWT = /eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g;
const BEARER = /\bBearer\s+[\w.~+/=-]+/gi;
const DB_URL_PASSWORD = /(postgres(?:ql)?:\/\/[^:\s/@]*:)[^@\s]+@/gi;
const URL_QUERY = /(\bhttps?:\/\/[^\s?#"'`)]+)\?[^\s#"'`)]*/gi;
// Ruta relativa (`/auth/callback?code=…`): al inicio del texto o tras espacio, comilla, `(` o `=`.
const RELATIVE_QUERY = /(^|[\s"'`(=])(\/[^\s?#"'`)]*)\?[^\s#"'`)]*/g;
const DRIZZLE_PARAMS = /\r?\nparams:[\s\S]*$/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

/** Quita secretos, tokens, parámetros SQL, queries de URL y correos de un texto. */
export function redactText(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= MIN_SECRET_LENGTH) out = out.split(secret).join(REDACTED);
  }
  return out
    .replace(DRIZZLE_PARAMS, '')
    .replace(PEM, REDACTED)
    .replace(JWT, REDACTED)
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(DB_URL_PASSWORD, `$1${REDACTED}@`)
    .replace(URL_QUERY, '$1')
    .replace(RELATIVE_QUERY, '$1$2')
    .replace(EMAIL, REDACTED);
}

/** URL sin query ni fragmento. */
export function stripUrlQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

/** Copia profunda con claves sensibles redactadas y textos depurados; tolera ciclos. */
export function redactDeep(
  value: unknown,
  secrets: readonly string[] = [],
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === 'string') return redactText(value, secrets);
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, secrets, depth + 1, seen));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_KEY.test(key) ? REDACTED : redactDeep(item, secrets, depth + 1, seen),
    ]),
  );
}

/** ¿El error (o algo en su cadena `cause`) es un DomainError? Esos son respuestas esperadas. */
export function isDomainErrorChain(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let i = 0; i < MAX_CAUSE_DEPTH; i += 1) {
    if (current === undefined || current === null || seen.has(current)) return false;
    if (isDomainError(current)) return true;
    seen.add(current);
    current = typeof current === 'object' ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

function scrubFrame(frame: StackFrame): StackFrame {
  const rest = { ...frame };
  delete rest.vars;
  return rest;
}

function scrubException(exception: Exception, secrets: readonly string[]): Exception {
  const out: Exception = { ...exception };
  if (typeof out.value === 'string') out.value = redactText(out.value, secrets);
  if (out.stacktrace?.frames) {
    out.stacktrace = { ...out.stacktrace, frames: out.stacktrace.frames.map(scrubFrame) };
  }
  if (out.mechanism?.data) {
    out.mechanism = {
      ...out.mechanism,
      data: redactDeep(out.mechanism.data, secrets) as Record<string, string | boolean>,
    };
  }
  return out;
}

/** Devuelve el evento depurado, o null si no debe enviarse (DomainError). */
export function scrubEvent<E extends Event>(
  event: E,
  hint: EventHint | undefined,
  secrets: readonly string[],
): E | null {
  if (isDomainErrorChain(hint?.originalException)) return null;

  const out: E = { ...event };
  delete out.user;
  delete out.breadcrumbs;

  if (event.request) {
    const { method, url } = event.request;
    out.request = {
      ...(method === undefined ? {} : { method }),
      ...(url === undefined ? {} : { url: stripUrlQuery(redactText(url, secrets)) }),
    };
  }
  if (event.message !== undefined) out.message = redactText(event.message, secrets);
  if (event.logentry) {
    out.logentry = {
      ...(event.logentry.message === undefined
        ? {}
        : { message: redactText(event.logentry.message, secrets) }),
    };
  }
  if (event.transaction !== undefined) out.transaction = redactText(event.transaction, secrets);
  if (event.exception?.values) {
    out.exception = {
      ...event.exception,
      values: event.exception.values.map((value) => scrubException(value, secrets)),
    };
  }
  if (event.tags) out.tags = redactDeep(event.tags, secrets) as NonNullable<Event['tags']>;
  if (event.extra) out.extra = redactDeep(event.extra, secrets) as NonNullable<Event['extra']>;
  if (event.contexts) {
    out.contexts = redactDeep(event.contexts, secrets) as NonNullable<Event['contexts']>;
  }
  return out;
}

/** `beforeSend` listo para Sentry. */
export function createBeforeSend(secrets: readonly string[]) {
  return (event: ErrorEvent, hint: EventHint): ErrorEvent | null =>
    scrubEvent(event, hint, secrets);
}
