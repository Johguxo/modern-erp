// Decorador del Logger (ADR-014): `error` además de registrarse en pino se reporta a Sentry.
// `warn`, `info` y `debug` nunca reportan. Reportar no puede afectar al request ni al job.
import type { ErrorReporter, ReportContext } from '../ports/error-reporter';
import type { LogFields, Logger } from '../ports/logger';

/** Campos del log que viajan como tags. Lista permitida: nunca userId ni correos. */
export const REPORT_TAG_KEYS = [
  'requestId',
  'tenantId',
  'action',
  'queue',
  'queueJobId',
  'process',
  'code',
  'reason',
  'pgCode',
  'errorName',
  'statusCode',
  'template',
  'routePath',
  'routeType',
  'digest',
] as const;

const MAX_TAG_LENGTH = 200;

function tagsOf(fields: LogFields): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const key of REPORT_TAG_KEYS) {
    const value = fields[key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      tags[key] = String(value).slice(0, MAX_TAG_LENGTH);
    }
  }
  return tags;
}

function report(
  reporter: ErrorReporter,
  fields: LogFields,
  bound: LogFields,
  message: string,
): void {
  const context: ReportContext = {
    tags: tagsOf({ ...bound, ...fields }),
    logMessage: message,
  };
  const error = fields.err ?? fields.error;
  if (error === undefined || error === null) reporter.captureMessage(message, context);
  else reporter.captureException(error, context);
}

export function withErrorReporting(
  base: Logger,
  getReporter: () => ErrorReporter,
  bound: LogFields = {},
): Logger {
  return {
    debug: (fields, message) => base.debug(fields, message),
    info: (fields, message) => base.info(fields, message),
    warn: (fields, message) => base.warn(fields, message),
    error: (fields, message) => {
      base.error(fields, message);
      try {
        report(getReporter(), fields, bound, message);
      } catch {
        // Un fallo del reporte nunca rompe a quien registra.
      }
    },
    child: (bindings) =>
      withErrorReporting(base.child(bindings), getReporter, { ...bound, ...bindings }),
  };
}
