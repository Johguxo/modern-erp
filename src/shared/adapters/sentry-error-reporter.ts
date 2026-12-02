// Adaptador Sentry del puerto ErrorReporter (ADR-014). Único archivo que importa @sentry/node.
// Solo captura errores: sin tracing, sin breadcrumbs, sin integraciones por defecto (nada de
// instrumentación de http/pg/fetch) y con OpenTelemetry fuera, para no tocar el runtime de Next.
import * as Sentry from '@sentry/node';

import type { ErrorReporter, ReportContext } from '../ports/error-reporter';
import { createBeforeSend } from './error-scrub';

/** `check` es el script `pnpm ops:sentry-check`. */
export type ReporterService = 'web' | 'worker' | 'check';

export interface SentryReporterOptions {
  readonly dsn: string;
  readonly service: ReporterService;
  readonly environment: string;
  readonly release?: string;
  /** Valores secretos del entorno que se redactan si aparecen en un texto. */
  readonly secrets: readonly string[];
  /** Solo pruebas: transporte en memoria en lugar de HTTP. */
  readonly transport?: Sentry.NodeOptions['transport'];
}

export interface SentryErrorReporter extends ErrorReporter {
  /** Cierra el cliente (pruebas y apagado). */
  close(timeoutMs?: number): Promise<boolean>;
}

const DEFAULT_FLUSH_MS = 2000;

/** Lanza si `Sentry.init` falla: el llamador (error-reporting.ts) lo traduce a «sin reporte». */
export function createSentryErrorReporter(options: SentryReporterOptions): SentryErrorReporter {
  const isWorker = options.service === 'worker';
  Sentry.init({
    dsn: options.dsn,
    environment: options.environment,
    ...(options.release === undefined ? {} : { release: options.release }),
    sendDefaultPii: false,
    maxBreadcrumbs: 0,
    skipOpenTelemetrySetup: true,
    // Sin esto `init` registra el hook ESM de import-in-the-middle aunque OTel esté apagado.
    registerEsmLoaderHooks: false,
    includeServerName: false,
    defaultIntegrations: false,
    integrations: [
      Sentry.linkedErrorsIntegration(),
      Sentry.dedupeIntegration(),
      Sentry.eventFiltersIntegration(),
      Sentry.functionToStringIntegration(),
      // Worker: una excepción o rechazo sin manejar se reporta y el proceso sale (Railway lo
      // reinicia). Web: Next ya tiene su propio listener de rechazos; aquí no se registra otro.
      ...(isWorker ? [Sentry.onUncaughtExceptionIntegration()] : []),
      Sentry.onUnhandledRejectionIntegration({ mode: isWorker ? 'strict' : 'none' }),
    ],
    initialScope: { tags: { service: options.service } },
    beforeSend: createBeforeSend(options.secrets),
    ...(options.transport === undefined ? {} : { transport: options.transport }),
  });

  const scopeFor = (context: ReportContext | undefined) => ({
    ...(context?.tags === undefined ? {} : { tags: { ...context.tags } }),
    ...(context?.logMessage === undefined ? {} : { extra: { logMessage: context.logMessage } }),
  });

  return {
    captureException: (error, context) => {
      Sentry.captureException(error, scopeFor(context));
    },
    captureMessage: (message, context) => {
      Sentry.captureMessage(message, { level: 'error', ...scopeFor(context) });
    },
    flush: (timeoutMs = DEFAULT_FLUSH_MS) => Sentry.flush(timeoutMs),
    close: (timeoutMs = DEFAULT_FLUSH_MS) => Sentry.close(timeoutMs),
  };
}
