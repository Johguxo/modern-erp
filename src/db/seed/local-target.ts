// Guardia de los scripts de seed y de alta del SuperAdmin: ¿la base y el Auth de Supabase son locales?
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export interface LocalTargetEnv {
  readonly NODE_ENV: string;
  readonly DATABASE_URL_ADMIN: string;
  readonly NEXT_PUBLIC_SUPABASE_URL: string;
}

function isLocalHost(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Local solo si no es producción y tanto la base como el Auth de Supabase apuntan a esta máquina. */
export function isLocalTarget(env: LocalTargetEnv): boolean {
  return (
    env.NODE_ENV !== 'production' &&
    isLocalHost(env.DATABASE_URL_ADMIN) &&
    isLocalHost(env.NEXT_PUBLIC_SUPABASE_URL)
  );
}
