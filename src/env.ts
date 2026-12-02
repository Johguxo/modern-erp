// Configuración del proceso validada con Zod (ADR-001, regla 9). Único punto de lectura de process.env.
// Solo servidor: no lo importes desde componentes cliente.
import { z } from 'zod';

/** Convierte cadenas vacías ("KEY=" en .env) en ausentes, para que cuenten como faltantes u opcionales. */
const emptyAsUndefined = (value: unknown) => (value === '' ? undefined : value);

const required = <T extends z.ZodType>(schema: T) => z.preprocess(emptyAsUndefined, schema);
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(emptyAsUndefined, schema.optional());

const postgresUrl = z
  .url()
  .refine(
    (value) => /^postgres(ql)?:\/\//.test(value),
    'debe empezar con postgres:// o postgresql://',
  );

/** Variables que la app necesita para arrancar (web y worker). */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_URL: required(z.url()),
  SESSION_SECRET: required(z.string().min(32, 'debe tener al menos 32 caracteres')),
  NEXT_PUBLIC_SUPABASE_URL: required(z.url()),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: required(z.string().min(1)),
  SUPABASE_SERVICE_ROLE_KEY: required(z.string().min(1)),
  DATABASE_URL: required(postgresUrl),
  DATABASE_URL_ADMIN: required(postgresUrl),
  RESEND_API_KEY: optional(z.string().min(1)),
  /**
   * Solo desarrollo: API HTTP de Mailpit (Supabase local). Sin Resend ni Mailpit no se envía nada.
   * Con NODE_ENV=production se ignora salvo que APP_URL sea local (build local para E2E).
   */
  MAILPIT_URL: optional(z.url()),
  MAIL_FROM: required(
    z.string().regex(/^.+<[^<>\s@]+@[^<>\s@]+>$/, 'debe tener el formato "Nombre <correo>"'),
  ),
  REMINDER_HOURS: z.preprocess(
    emptyAsUndefined,
    z.coerce.number().int().positive().max(720).default(24),
  ),
  SENTRY_DSN: optional(z.url()),
  LOG_LEVEL: optional(z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])),
  /** Dónde viven los archivos (ADR-013): Supabase Storage (local y CI) o Google Cloud Storage (producción). */
  FILE_STORAGE_PROVIDER: z.preprocess(
    emptyAsUndefined,
    z.enum(['supabase', 'gcs']).default('supabase'),
  ),
  /** Solo con `gcs`: JSON de la cuenta de servicio en base64. Nunca se registra. */
  GCP_SERVICE_ACCOUNT_KEY_B64: optional(z.string().min(1)),
  /** Solo con `gcs`: nombres de los buckets reales. */
  GCS_BUCKET_DOCUMENTS: optional(z.string().min(1)),
  GCS_BUCKET_BRAND_ASSETS: optional(z.string().min(1)),
});

const GCS_REQUIRED_KEYS = [
  'GCP_SERVICE_ACCOUNT_KEY_B64',
  'GCS_BUCKET_DOCUMENTS',
  'GCS_BUCKET_BRAND_ASSETS',
] as const;

/** Variables que solo exige `pnpm db:seed`. */
export const seedEnvSchema = z.object({
  SEED_SUPERADMIN_EMAIL: required(z.email()),
  SEED_DEFAULT_PASSWORD: required(z.string().min(12, 'debe tener al menos 12 caracteres')),
});

/** Variables que solo exigen las migraciones (drizzle-kit, CI): la conexión del rol dueño. */
export const migrationEnvSchema = z.object({
  DATABASE_URL_ADMIN: required(postgresUrl),
});

/** Variables de .env.example que no lee la app (las usa el MCP de Supabase de Claude Code). */
export const TOOLING_ONLY_KEYS = ['SUPABASE_PROJECT_REF', 'SUPABASE_ACCESS_TOKEN'] as const;

export type Env = z.infer<typeof envSchema>;
export type SeedEnv = z.infer<typeof seedEnvSchema>;
export type MigrationEnv = z.infer<typeof migrationEnvSchema>;
/** Origen de las variables: process.env o un objeto equivalente (pruebas). */
export type EnvSource = Readonly<Record<string, string | undefined>>;

function formatIssues(error: z.ZodError): string {
  // Solo nombres y motivos: nunca valores, para no filtrar secretos en logs.
  const lines = error.issues.map((issue) => {
    const key = issue.path.join('.') || '(raíz)';
    const reason = issue.code === 'invalid_type' ? 'falta o tiene un tipo inválido' : issue.message;
    return `  - ${key}: ${reason}`;
  });
  return `Variables de entorno inválidas o faltantes:\n${lines.join('\n')}\nRevisa .env.example.`;
}

function parseWith<T extends z.ZodType>(schema: T, source: EnvSource): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new Error(formatIssues(result.error));
  }
  return result.data;
}

export function parseEnv(source: EnvSource): Env {
  const result = envSchema.safeParse(source);
  // Con `FILE_STORAGE_PROVIDER=gcs` exige las variables de GCS, y lo informa aunque otras fallen.
  const gcsIssues: z.core.$ZodIssue[] =
    (result.success ? result.data.FILE_STORAGE_PROVIDER : source.FILE_STORAGE_PROVIDER?.trim()) ===
    'gcs'
      ? GCS_REQUIRED_KEYS.filter((key) => !source[key]?.trim()).map((key) => ({
          code: 'custom',
          path: [key],
          message: 'es obligatoria cuando FILE_STORAGE_PROVIDER=gcs',
          input: undefined,
        }))
      : [];
  if (result.success && gcsIssues.length === 0) return result.data;
  const issues = [...(result.success ? [] : result.error.issues), ...gcsIssues];
  throw new Error(formatIssues({ issues } as z.ZodError));
}

export function parseSeedEnv(source: EnvSource = process.env): SeedEnv {
  return parseWith(seedEnvSchema, source);
}

export function parseMigrationEnv(source: EnvSource = process.env): MigrationEnv {
  return parseWith(migrationEnvSchema, source);
}

let cached: Env | undefined;

/**
 * Entorno validado, perezoso y memoizado. No se valida al importar para que `next build` compile
 * sin .env.local aunque una página importe este archivo (directa o indirectamente). La validación
 * temprana al arrancar la hacen src/instrumentation-node.ts (web) y src/worker.ts.
 */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/**
 * Datos del despliegue para el reporte de errores (ADR-014). Railway los inyecta; no son
 * configuración de la app, por eso no pasan por `envSchema` ni van en .env.example.
 */
export function getRuntimeInfo(source: EnvSource = process.env): {
  environment: string;
  release: string | undefined;
} {
  const nodeEnv = source.NODE_ENV?.trim() || 'development';
  return {
    environment: source.RAILWAY_ENVIRONMENT_NAME?.trim() || nodeEnv,
    release: source.RAILWAY_GIT_COMMIT_SHA?.trim() || undefined,
  };
}
