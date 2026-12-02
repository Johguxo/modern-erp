// Arranque del servidor web en el runtime Node.js: validación del entorno y reporte de errores.
// Va en un archivo aparte porque Next también compila instrumentation.ts para Edge,
// donde process.exit no existe y @sentry/node no corre.
import { getEnv } from './env';
import { getErrorReporter, initErrorReporting } from './shared/adapters/error-reporting';
import { getLogger } from './shared/adapters/pino-logger';
import { isDomainError } from './shared/errors';
import { noopErrorReporter } from './shared/ports/error-reporter';

export function validateEnvOnStartup(): void {
  try {
    getEnv();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

export async function startNodeInstrumentation(): Promise<void> {
  validateEnvOnStartup();
  const reporter = await initErrorReporting('web');
  // Envía lo pendiente al apagar, sin interferir con el cierre de Next (no llama a process.exit).
  if (reporter !== noopErrorReporter) {
    process.once('SIGTERM', () => void getErrorReporter().flush(2000));
  }
}

/** Digests de Next que son control de flujo (redirect, 404, render dinámico), no fallos. */
const CONTROL_DIGEST = /^(NEXT_|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT_SIDE_RENDERING)/;

function digestOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const digest = (error as { digest?: unknown }).digest;
  return typeof digest === 'string' ? digest : undefined;
}

export interface RequestErrorInfo {
  readonly routePath: string;
  readonly routeType: string;
}

/**
 * Registra y reporta un error que escapó del request. Usa la plantilla de la ruta (nunca la ruta
 * real, que puede llevar tokens). Nunca lanza.
 */
export function reportRequestError(error: unknown, context: RequestErrorInfo): void {
  try {
    const digest = digestOf(error);
    if (digest !== undefined && CONTROL_DIGEST.test(digest)) return;
    if (isDomainError(error)) return;
    getLogger().error(
      {
        err: error,
        routePath: context.routePath,
        routeType: context.routeType,
        ...(digest === undefined ? {} : { digest }),
      },
      'unhandled request error',
    );
  } catch {
    // Reportar no puede romper la respuesta.
  }
}
