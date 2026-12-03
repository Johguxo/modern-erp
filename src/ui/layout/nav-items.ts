// Ítems del menú lateral. Los permisos de cada ítem salen de ROUTE_ACCESS (route-access.ts), el
// mismo mapa que usan las páginas. Las rutas nuevas se agregan con su historia.
import type { Route } from 'next';

import type { Permission } from '@/shared/permissions';
import { messages } from '@/ui/messages/es-PE';

import { permissionsForRoute } from './route-access';

export interface NavItem {
  readonly href: Route;
  readonly label: string;
  /** Rutas extra donde el ítem también se marca activo (p. ej. las pestañas del catálogo). */
  readonly activePrefixes?: readonly string[];
}

/** El ítem está activo en su ruta, en sus subrutas y en los prefijos extra declarados. */
export function isNavItemActive(item: NavItem, pathname: string): boolean {
  return [item.href as string, ...(item.activePrefixes ?? [])].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export const APP_NAV: readonly NavItem[] = [
  { href: '/bandeja', label: messages.nav.inbox },
  {
    href: '/solicitudes/nueva',
    label: messages.nav.newRequest,
  },
  {
    href: '/configuracion/productos',
    label: messages.nav.catalog,
    activePrefixes: ['/configuracion/equipos', '/configuracion/centros-de-costo'],
  },
  { href: '/configuracion/stock', label: messages.nav.stock },
  { href: '/configuracion/usuarios', label: messages.nav.users },
  {
    href: '/configuracion/aprobaciones',
    label: messages.nav.approvals,
  },
  { href: '/configuracion/empresa', label: messages.nav.company },
];

/**
 * Sin permisos (todavía no hay ctx) se muestran todos; con permisos, solo los ítems cuya ruta
 * permite al usuario (alguno de sus permisos). Una ruta fuera de ROUTE_ACCESS es visible.
 */
export function visibleNavItems(
  items: readonly NavItem[],
  permissions?: ReadonlySet<Permission>,
): NavItem[] {
  if (!permissions) return [...items];
  return items.filter((item) => {
    const required = permissionsForRoute(item.href);
    return !required || required.some((permission) => permissions.has(permission));
  });
}

/** Menú de la consola LinkUs (E1-H4): solo SuperAdmins llegan a /admin. */
export const ADMIN_NAV: readonly NavItem[] = [
  { href: '/admin/clientes', label: messages.admin.nav.tenants },
];
