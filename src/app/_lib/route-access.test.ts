// Cobertura de guards: toda página de (app) está en ROUTE_ACCESS y llama a
// requirePageAccess('<su ruta>'); toda ruta del mapa tiene su página.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ROUTE_ACCESS } from '@/ui/layout/route-access';

const APP_DIR = join(process.cwd(), 'src', 'app', '(app)');

// Excepciones justificadas: la página resuelve el acceso por su cuenta, pero con el mismo mapa.
// Valor: el texto que la página debe contener en lugar de requirePageAccess.
const EXEMPT: Readonly<Record<string, string>> = {
  // El rol sin permisos de solicitudes (compras) aterriza aquí tras el login y ve un estado vacío,
  // no un 404. Los permisos del mapa sí gobiernan el menú.
  '/bandeja': "canAccessRoute('/bandeja'",
};

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** La llamada aparece en una línea de código (no comentada) y con await. */
const callsGuard = (source: string, route: string): boolean =>
  new RegExp(`^(?!\\s*(//|\\*)).*await requirePageAccess\\('${escape(route)}'\\)`, 'm').test(
    source,
  );

function findPages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return findPages(full);
    return entry.name === 'page.tsx' ? [full] : [];
  });
}

/** src/app/(app)/a/[id]/page.tsx → /a/[id] (sin los grupos de rutas). */
function routeOf(file: string): string {
  const segments = relative(APP_DIR, file)
    .split(sep)
    .slice(0, -1)
    .filter((segment) => !/^\(.*\)$/.test(segment));
  return `/${segments.join('/')}`;
}

const pages = findPages(APP_DIR).map((file) => ({ file, route: routeOf(file) }));

describe('guards de rutas de (app)', () => {
  it('encuentra las páginas', () => {
    expect(pages.length).toBeGreaterThan(0);
  });

  it.each(pages)('$route está en ROUTE_ACCESS', ({ route }) => {
    expect(Object.keys(ROUTE_ACCESS)).toContain(route);
  });

  it.each(pages.filter(({ route }) => !(route in EXEMPT)))(
    '$route llama a requirePageAccess con su propia ruta',
    ({ file, route }) => {
      expect(callsGuard(readFileSync(file, 'utf8'), route)).toBe(true);
    },
  );

  it.each(pages.filter(({ route }) => route in EXEMPT))(
    '$route (exenta) revisa el acceso con el mapa',
    ({ file, route }) => {
      const source = readFileSync(file, 'utf8');
      expect(source).toContain('requireCtx()');
      expect(source).toContain(EXEMPT[route]);
    },
  );

  it('toda ruta de ROUTE_ACCESS tiene su página', () => {
    const routes = new Set(pages.map((page) => page.route));
    expect(Object.keys(ROUTE_ACCESS).filter((route) => !routes.has(route))).toEqual([]);
  });

  it('las excepciones siguen siendo páginas reales', () => {
    const routes = new Set(pages.map((page) => page.route));
    expect(Object.keys(EXEMPT).filter((route) => !routes.has(route))).toEqual([]);
  });
});
