// Datos de demo (E7-H1): Genrent (demo), Empresa prueba, sus SOF y el SuperAdmin.
//   pnpm db:seed                          → solo en local; contraseña = SEED_DEFAULT_PASSWORD
//   pnpm db:seed --load                   → además, 5,000 solicitudes CARGA-* para medir rendimiento
//   pnpm db:seed --allow-production       → fuera de local (usa la misma contraseña: cámbiala después)
// Lee .env.local (si existe) y las variables del entorno. Nunca imprime contraseñas ni claves.
import { isLocalTarget } from '@/composition/seed/local-target';
import { seedLoad } from '@/composition/seed/seed-load';
import { seedDemo, SeedError, type SeedDemoResult } from '@/composition/seed/seed-demo';
import { seedRequests } from '@/composition/seed/seed-requests';
import { closeDatabases, getDbAdmin } from '@/db/admin';
import { getEnv, parseSeedEnv } from '@/env';
import { getLogger } from '@/shared/adapters/pino-logger';
import { createSupabaseAuthAdmin } from '@/shared/adapters/supabase-auth-admin';
import { systemClock } from '@/shared/adapters/system-clock';
import type { Logger } from '@/shared/ports/logger';

function out(text: string): void {
  process.stdout.write(`${text}\n`);
}

async function seedSofs(
  result: Extract<SeedDemoResult, { status: 'seeded' }>,
  logger: Logger,
): Promise<void> {
  try {
    await seedRequests(
      { clock: systemClock, logger },
      { genrent: result.genrent, prueba: result.pruebaTenant },
    );
  } catch (error) {
    logger.error({ err: error }, 'seed: fallaron las solicitudes');
    throw new SeedError(
      'El seed quedó a medias (solicitudes). Corre `pnpm db:reset` y vuelve a intentar.',
      { cause: error },
    );
  }
}

async function main(): Promise<number> {
  const allowProduction = process.argv.includes('--allow-production');
  const load = process.argv.includes('--load');
  const env = getEnv();
  const seed = parseSeedEnv();

  if (!isLocalTarget(env)) {
    if (!allowProduction) {
      process.stderr.write(
        'Las conexiones a la base o el Auth de Supabase no son locales. Si de verdad quieres sembrar datos de demo ahí, vuelve a correr con --allow-production.\n',
      );
      return 1;
    }
    out(
      'Aviso: sembrando fuera de local con SEED_DEFAULT_PASSWORD. Cambia las contraseñas de las cuentas de demo. Los SOF pendientes entrarán a los recordatorios del worker y enviarán correos a las cuentas demo.',
    );
  }

  try {
    const logger = getLogger();
    const result = await seedDemo({
      db: getDbAdmin(),
      authAdmin: createSupabaseAuthAdmin(),
      logger,
      clock: systemClock,
      password: seed.SEED_DEFAULT_PASSWORD,
      superAdminEmail: seed.SEED_SUPERADMIN_EMAIL,
    });
    if (result.status === 'already_seeded') {
      out('La demo ya está sembrada. Para resembrar: pnpm db:reset && pnpm db:seed');
    } else {
      await seedSofs(result, logger);
      out('Datos de demo creados: Genrent (demo) y Empresa prueba.');
    }

    if (load) {
      const loaded = await seedLoad({ db: getDbAdmin(), logger, clock: systemClock });
      out(
        loaded.status === 'loaded'
          ? `Carga creada: ${loaded.count} solicitudes CARGA-* en Genrent (demo), sin aprobación (solo para rendimiento).`
          : 'La carga ya existe (hay solicitudes CARGA-*): no se agregó nada.',
      );
    }
    return 0;
  } catch (error) {
    if (error instanceof SeedError) {
      process.stderr.write(`${error.message}\n`);
      return 1;
    }
    throw error;
  } finally {
    await closeDatabases();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    const reason = error instanceof Error ? error.message : 'error desconocido';
    process.stderr.write(`No se pudo sembrar la demo: ${reason}\n`);
    process.exit(1);
  },
);
