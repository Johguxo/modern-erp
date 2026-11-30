// Contexto de cada caso de uso (ADR-001 regla 6). Satisface TenantScope de @/db por estructura.
import type { Permission, Role } from './permissions';

export type Locale = 'es-PE';

export interface Ctx {
  readonly tenantId: string;
  readonly userId: string;
  readonly roles: readonly Role[];
  readonly permissions: ReadonlySet<Permission>;
  readonly locale: Locale;
  /** Zona horaria IANA del tenant (por ejemplo, America/Lima). */
  readonly timezone: string;
  readonly requestId: string;
  /** Cliente suspendido, cancelado o sin suscripción vigente: solo lectura (ADR-006). */
  readonly readOnly: boolean;
}

/**
 * Contexto de la consola de plataforma (ADR-007): un SuperAdmin, sin tenant ni permisos de tenant.
 * Los casos de uso de plataforma vuelven a revisar platform_admins dentro de su transacción.
 */
export interface PlatformCtx {
  readonly userId: string;
  readonly requestId: string;
}

/**
 * Contexto de un job de sistema (ADR-011): sin usuario ni permisos, solo el tenant sobre el que
 * actúa. Los casos de uso que lo reciben escriben eventos con `actor_type 'system'`.
 */
export interface SystemCtx {
  readonly tenantId: string;
  readonly requestId: string;
}
