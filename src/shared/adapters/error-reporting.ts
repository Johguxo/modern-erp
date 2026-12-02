// Estado del reporte de errores del proceso (ADR-014). Solo la web (instrumentation) y el worker
// llaman a `initErrorReporting`; scripts y pruebas se quedan en el reporte vacío. Sin SENTRY_DSN no
// se carga @sentry/node ni se abre ninguna conexión.
import { getEnv, getRuntimeInfo } from '../../env';
import { noopErrorReporter, type ErrorReporter } from '../ports/error-reporter';
import { collectSecrets } from './error-scrub';
import type { ReporterService, SentryReporterOptions } from './sentry-error-reporter';

type ReporterFactory = (options: SentryReporterOptions) => ErrorReporter;

const globalState = globalThis as typeof globalThis & { __linkusErrorReporter?: ErrorReporter };

export function getErrorReporter(): ErrorReporter {
  return globalState.__linkusErrorReporter ?? noopErrorReporter;
}

/** Solo pruebas: fija (o limpia con undefined) el reporte del proceso. */
export function setErrorReporter(reporter: ErrorReporter | undefined): void {
  globalState.__linkusErrorReporter = reporter;
}

export interface InitErrorReportingOptions {
  /** Solo pruebas: reemplaza la creación del adaptador Sentry. */
  readonly factory?: ReporterFactory;
  /** Solo pruebas: entorno alterno al de process.env. */
  readonly source?: Readonly<Record<string, string | undefined>>;
}

/**
 * Activa el reporte si hay SENTRY_DSN. Nunca lanza: si algo falla, el proceso sigue sin reporte
 * (un fallo del reporte no puede tumbar la app).
 */
export async function initErrorReporting(
  service: ReporterService,
  options: InitErrorReportingOptions = {},
): Promise<ErrorReporter> {
  let env: ReturnType<typeof getEnv> | undefined;
  if (options.source === undefined) {
    try {
      env = getEnv();
    } catch {
      // Entorno inválido: sin reporte y en silencio; el arranque (startWorker o la validación de
      // la web) ya informa qué variable falta.
      return getErrorReporter();
    }
  }
  try {
    const source = options.source ?? process.env;
    const dsn = (env?.SENTRY_DSN ?? source.SENTRY_DSN)?.trim();
    if (!dsn) return getErrorReporter();

    const factory =
      options.factory ?? (await import('./sentry-error-reporter')).createSentryErrorReporter;
    const { environment, release } = getRuntimeInfo(source);
    const reporter = factory({
      dsn,
      service,
      environment,
      ...(release === undefined ? {} : { release }),
      secrets: collectSecrets({ ...source, ...env }),
    });
    setErrorReporter(reporter);
    return reporter;
  } catch (error) {
    const name = error instanceof Error ? error.name : typeof error;
    try {
      // Import dinámico: el logger depende de este módulo (evita el ciclo al cargar).
      const { getLogger } = await import('./pino-logger');
      getLogger().warn({ errorName: name }, 'error reporting disabled: init failed');
    } catch {
      process.stderr.write(['error reporting disabled:', name, '\n'].join(' '));
    }
    return getErrorReporter();
  }
}
