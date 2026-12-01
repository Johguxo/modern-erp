// Datos maestros de la demo (E7-H1): los de docs/ui/prototipo (códigos, equipos, precios) con
// nombres de personas inventados. Solo datos y funciones puras; la inserción vive en seed-demo.ts.
import type { Role } from '@/shared/permissions';

export interface DemoUser {
  readonly key: string;
  readonly fullName: string;
  readonly email: string;
  readonly roles: readonly Role[];
}

export interface DemoProduct {
  readonly code: string;
  readonly name: string;
  readonly unit: string;
  readonly category: string;
  /** Precio de referencia en PEN, con 2 decimales; null si no tiene. */
  readonly price: string | null;
  /** Stock inicial (texto, nunca number); null = sin movimiento inicial. */
  readonly stock: string | null;
}

export interface DemoCode {
  readonly code: string;
  readonly name: string;
}

export interface DemoTenant {
  readonly name: string;
  readonly slug: string;
  readonly planCode: 'starter' | 'business';
  readonly sequence: { readonly prefix: string; readonly nextNumber: number };
  readonly users: readonly DemoUser[];
  readonly costCenters: readonly DemoCode[];
  readonly equipment: readonly (DemoCode & { readonly type: string })[];
  readonly products: readonly DemoProduct[];
  /** `key` del usuario que registra el stock inicial. */
  readonly stockActorKey: string;
}

export const GENRENT_SLUG = 'genrent-demo';
export const EMPRESA_PRUEBA_SLUG = 'empresa-prueba';

const GENRENT_USERS: readonly DemoUser[] = [
  { key: 'ana', fullName: 'Ana Torres', email: 'ana.torres@demo.linkus.pe', roles: ['admin'] },
  {
    key: 'carlos',
    fullName: 'Carlos Mendoza',
    email: 'carlos.mendoza@demo.linkus.pe',
    roles: ['requester'],
  },
  {
    key: 'luis',
    fullName: 'Luis Ramírez',
    email: 'luis.ramirez@demo.linkus.pe',
    roles: ['requester'],
  },
  {
    key: 'jhony',
    fullName: 'Jhony Paredes',
    email: 'jhony.paredes@demo.linkus.pe',
    roles: ['warehouse'],
  },
  { key: 'ruby', fullName: 'Ruby Salas', email: 'ruby.salas@demo.linkus.pe', roles: ['approver'] },
  {
    key: 'sergio',
    fullName: 'Sergio Vargas',
    email: 'sergio.vargas@demo.linkus.pe',
    roles: ['approver'],
  },
];

function product(
  code: string,
  name: string,
  unit: string,
  category: string,
  price: string | null,
  stock: string | null,
): DemoProduct {
  return { code, name, unit, category, price, stock };
}

// Precios de las líneas de los SOF del prototipo: FLT-9009 85, ACE-1540 62, COR-3310 540,
// EMP-0712 654 (SOF-0142 = S/ 1,860.00); CON-0220 320 + 6 × FUS-0063 15 = S/ 410 (SOF-0139);
// REG-0450 460 + ROD-6205 180 = S/ 640 (SOF-0141). FUS-0063 queda con 4 de stock: la vista previa
// de la entrega de SOF-0139 advierte saldo negativo.
const GENRENT_PRODUCTS: readonly DemoProduct[] = [
  product('FLT-9009', 'Filtro de aceite', 'UND', 'Filtros', '85.00', '14'),
  product('FLT-2020', 'Filtro de combustible', 'UND', 'Filtros', '120.00', '6'),
  product('FLT-5541', 'Filtro de aire', 'UND', 'Filtros', '210.00', null),
  product('ACE-1540', 'Aceite 15W-40 (galón)', 'GAL', 'Lubricantes', '62.00', '60'),
  product('ACE-5W30', 'Aceite sintético 5W-30 (galón)', 'GAL', 'Lubricantes', '98.00', '24'),
  product('GRA-0100', 'Grasa multiuso (cartucho)', 'UND', 'Lubricantes', '28.00', '40'),
  product('COR-3310', 'Correa del alternador', 'UND', 'Transmisión', '540.00', '5'),
  product('COR-3320', 'Correa del ventilador', 'UND', 'Transmisión', '310.00', '4'),
  product('EMP-0712', 'Kit de empaquetaduras', 'KIT', 'Motor', '654.00', '3'),
  product('ROD-6205', 'Rodamiento 6205', 'UND', 'Rodamientos', '180.00', '10'),
  product('ROD-6308', 'Rodamiento 6308', 'UND', 'Rodamientos', '240.00', '8'),
  product('REG-0450', 'Regulador de voltaje', 'UND', 'Eléctrico', '460.00', '2'),
  product('CON-0220', 'Contactor 220 V', 'UND', 'Eléctrico', '320.00', '8'),
  product('FUS-0063', 'Fusible 63 A', 'UND', 'Eléctrico', '15.00', '4'),
  product('BAT-1200', 'Batería 12 V 200 Ah', 'UND', 'Eléctrico', '890.00', '3'),
  product('MAN-0150', 'Manguera hidráulica 1/2"', 'MTR', 'Hidráulica', '75.00', '50'),
  product('BOM-0300', 'Bomba de agua', 'UND', 'Refrigeración', '720.00', '2'),
  product('TER-0045', 'Termostato', 'UND', 'Refrigeración', '95.00', '9'),
  product('INY-0770', 'Inyector de combustible', 'UND', 'Motor', '1250.00', '1'),
  product('EPP-0010', 'Guantes de seguridad', 'PAR', 'Seguridad', null, '30'),
];

export const GENRENT_DEMO: DemoTenant = {
  name: 'Genrent (demo)',
  slug: GENRENT_SLUG,
  planCode: 'business',
  // El primer SOF enviado sale como SOF-0139; con los cuatro de la demo la secuencia termina en 143.
  sequence: { prefix: 'SOF-', nextNumber: 139 },
  users: GENRENT_USERS,
  costCenters: [
    { code: 'MANT-PREV', name: 'Mantenimiento preventivo' },
    { code: 'MANT-CORR', name: 'Mantenimiento correctivo' },
    { code: 'OPER', name: 'Operaciones' },
  ],
  equipment: [
    { code: 'GEN-045', name: 'Motor principal', type: 'Grupo electrógeno' },
    { code: 'GEN-046', name: 'Motor auxiliar', type: 'Grupo electrógeno' },
    { code: 'GEN-112', name: 'Alternador', type: 'Grupo electrógeno' },
    { code: 'GEN-031', name: 'Tablero de control', type: 'Grupo electrógeno' },
    { code: 'GEN-078', name: 'Sistema de refrigeración', type: 'Grupo electrógeno' },
  ],
  products: GENRENT_PRODUCTS,
  stockActorKey: 'jhony',
};

export const EMPRESA_PRUEBA: DemoTenant = {
  name: 'Empresa prueba',
  slug: EMPRESA_PRUEBA_SLUG,
  planCode: 'starter',
  sequence: { prefix: 'SOF-', nextNumber: 1 },
  users: [
    {
      key: 'admin',
      fullName: 'Admin Prueba',
      email: 'admin@prueba.demo.linkus.pe',
      roles: ['admin', 'warehouse', 'approver'],
    },
    {
      key: 'solicitante',
      fullName: 'Solicitante Prueba',
      email: 'solicitante@prueba.demo.linkus.pe',
      roles: ['requester'],
    },
  ],
  costCenters: [{ code: 'PRB-CC', name: 'Centro de prueba' }],
  equipment: [{ code: 'PRB-EQ1', name: 'Equipo de prueba', type: 'Prueba' }],
  products: [
    product('PRB-001', 'Producto de prueba 1', 'UND', 'Prueba', '10.00', '20'),
    product('PRB-002', 'Producto de prueba 2', 'UND', 'Prueba', '25.00', '10'),
  ],
  stockActorKey: 'admin',
};

/** Correo con etiqueta para que las pruebas no choquen entre sí: `ana@d` → `ana.t1@d`. */
export function taggedEmail(email: string, tag: string | undefined): string {
  if (!tag) return email;
  const at = email.indexOf('@');
  return `${email.slice(0, at)}.${tag}${email.slice(at)}`;
}

export function taggedSlug(slug: string, tag: string | undefined): string {
  return tag ? `${slug}-${tag}` : slug;
}

export function taggedName(name: string, tag: string | undefined): string {
  return tag ? `${name} ${tag}` : name;
}
