// Comprueba la conexión con Sentry (E7-H3b, ADR-014): envía un evento de prueba con el DSN del
// entorno y espera la confirmación de envío. Nunca imprime el DSN.
//   pnpm ops:sentry-check
// Lee .env.local (si existe) y las variables del entorno. Revisa después el evento en Sentry,
// con el tag service=check.
import { getErrorReporter, initErrorReporting } from '@/shared/adapters/error-reporting';
import { noopErrorReporter } from '@/shared/ports/error-reporter';

const FLUSH_TIMEOUT_MS = 5000;

async function main(): Promise<number> {
  await initErrorReporting('check');
  const reporter = getErrorReporter();
  if (reporter === noopErrorReporter) {
    process.stderr.write(
      'SENTRY_DSN no está definido (o es inválido): no hay nada que comprobar.\n',
    );
    return 1;
  }

  reporter.captureMessage('sentry-check: evento de prueba (puedes ignorarlo)', {
    tags: { process: 'sentry-check' },
  });
  const delivered = await reporter.flush(FLUSH_TIMEOUT_MS);
  if (!delivered) {
    process.stderr.write(
      `Sentry no confirmó el envío en ${FLUSH_TIMEOUT_MS / 1000} s. Revisa SENTRY_DSN y la red.\n`,
    );
    return 1;
  }
  process.stdout.write(
    'Envío terminado. Confirma que el evento llegó a Sentry (service=check): un DSN incorrecto también termina sin error.\n',
  );
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    // Solo el nombre: un error de entorno (getEnv) ya trae un mensaje sin valores.
    process.stderr.write(`${error instanceof Error ? error.message : 'Error desconocido'}\n`);
    process.exit(1);
  });
