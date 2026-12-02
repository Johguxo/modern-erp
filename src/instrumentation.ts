// Next.js llama a register() una vez al arrancar el servidor (`next dev` y `next start`).
// Si falta una variable obligatoria, el servidor no arranca.
// En `next build` no se valida ni se activa el reporte de errores, para poder compilar sin
// .env.local (CI).
import type { Instrumentation } from 'next';

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;

  const { startNodeInstrumentation } = await import('./instrumentation-node');
  await startNodeInstrumentation();
}

// Errores que escapan de render, route handlers y server actions (ADR-014). Los errores que
// `action()`/`route()` capturan se reportan por logger.error y no llegan aquí.
export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportRequestError } = await import('./instrumentation-node');
  reportRequestError(error, context);
};
