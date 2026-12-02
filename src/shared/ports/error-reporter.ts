// Puerto de reporte de errores inesperados (ADR-014). Adaptador: src/shared/adapters/sentry-error-reporter.ts.
// Nunca lanza: un fallo del reporte no debe afectar al request ni al job que lo originó.

export interface ReportContext {
  /** Solo valores de lista permitida (requestId, tenantId, queue...): nunca userId ni correos. */
  readonly tags?: Readonly<Record<string, string>>;
  /** Texto fijo del log que originó el reporte (no incluye datos del usuario). */
  readonly logMessage?: string;
}

export interface ErrorReporter {
  /** Si no hay reporte configurado, no hace nada. */
  captureException(error: unknown, context?: ReportContext): void;
  captureMessage(message: string, context?: ReportContext): void;
  /** Espera a que se envíen los eventos pendientes (antes de salir del proceso). */
  flush(timeoutMs?: number): Promise<boolean>;
}

/** Reporte desactivado (sin DSN, scripts, pruebas). */
export const noopErrorReporter: ErrorReporter = {
  captureException: () => undefined,
  captureMessage: () => undefined,
  flush: () => Promise.resolve(true),
};
