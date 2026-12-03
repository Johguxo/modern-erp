// Mapa único ruta → permisos de las páginas de (app). Lo usan el guard de página
// (`requirePageAccess`) y el menú lateral (`visibleNavItems`), así no se escriben en dos sitios.
// Datos y funciones puras: sin next/* ni react. Basta con uno de los permisos de la lista.
// Los casos de uso siguen revisando su permiso (ADR-002); esto solo cubre páginas y menú.
import type { Permission } from '@/shared/permissions';

export const ROUTE_ACCESS = {
  '/bandeja': ['requests.create', 'requests.read_own', 'requests.read_all'],
  '/solicitudes/nueva': ['requests.create'],
  // El caso de uso decide si esa solicitud en particular se puede ver.
  '/solicitudes/[id]': ['requests.read_own', 'requests.read_all'],
  '/solicitudes/[id]/editar': ['requests.create'],
  '/configuracion/productos': ['catalog.manage'],
  '/configuracion/equipos': ['catalog.manage'],
  '/configuracion/centros-de-costo': ['catalog.manage'],
  '/configuracion/importaciones/[id]': ['catalog.manage'],
  '/configuracion/stock': ['inventory.manage'],
  '/configuracion/stock/importaciones/[id]': ['inventory.manage'],
  '/configuracion/usuarios': ['users.manage'],
  '/configuracion/aprobaciones': ['approval_policies.manage'],
  '/configuracion/empresa': ['settings.manage'],
} as const satisfies Record<string, readonly Permission[]>;

export type AccessRoute = keyof typeof ROUTE_ACCESS;

/** Permisos de una ruta; undefined si la ruta no está en el mapa (sin restricción). */
export function permissionsForRoute(route: string): readonly Permission[] | undefined {
  return (ROUTE_ACCESS as Record<string, readonly Permission[]>)[route];
}

/** true si el usuario tiene al menos uno de los permisos de la ruta. */
export function canAccessRoute(route: AccessRoute, permissions: ReadonlySet<Permission>): boolean {
  return ROUTE_ACCESS[route].some((permission) => permissions.has(permission));
}
