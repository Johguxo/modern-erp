import { describe, expect, it } from 'vitest';

import {
  EMPRESA_PRUEBA,
  GENRENT_DEMO,
  taggedEmail,
  taggedName,
  taggedSlug,
  type DemoTenant,
} from './demo-data';

const CODE = /^[A-Z0-9][A-Z0-9._/-]*$/;
const all: readonly DemoTenant[] = [GENRENT_DEMO, EMPRESA_PRUEBA];

describe('demo-data', () => {
  it('Genrent tiene 20 productos, 5 equipos, 3 centros y 6 usuarios', () => {
    expect(GENRENT_DEMO.products).toHaveLength(20);
    expect(GENRENT_DEMO.equipment.map((e) => e.code)).toEqual([
      'GEN-045',
      'GEN-046',
      'GEN-112',
      'GEN-031',
      'GEN-078',
    ]);
    expect(GENRENT_DEMO.costCenters.map((c) => c.code)).toEqual(['MANT-PREV', 'MANT-CORR', 'OPER']);
    expect(GENRENT_DEMO.users).toHaveLength(6);
  });

  it('los códigos cumplen el formato del catálogo y no se repiten', () => {
    for (const tenant of all) {
      const codes = [
        ...tenant.products.map((p) => p.code),
        ...tenant.equipment.map((e) => e.code),
        ...tenant.costCenters.map((c) => c.code),
      ];
      for (const code of codes) expect(code).toMatch(CODE);
      expect(new Set(tenant.products.map((p) => p.code)).size).toBe(tenant.products.length);
    }
  });

  it('los precios del prototipo y el stock de FUS-0063', () => {
    const byCode = new Map(GENRENT_DEMO.products.map((p) => [p.code, p]));
    expect(byCode.get('FLT-9009')?.price).toBe('85.00');
    expect(byCode.get('ACE-1540')?.price).toBe('62.00');
    expect(byCode.get('COR-3310')?.price).toBe('540.00');
    expect(byCode.get('EMP-0712')?.price).toBe('654.00');
    expect(byCode.get('FUS-0063')?.stock).toBe('4');
  });

  it('correos únicos en minúsculas; el actor del stock existe', () => {
    const emails = all.flatMap((t) => t.users.map((u) => u.email));
    expect(new Set(emails).size).toBe(emails.length);
    for (const email of emails) expect(email).toBe(email.toLowerCase());
    for (const tenant of all) {
      expect(tenant.users.some((u) => u.key === tenant.stockActorKey)).toBe(true);
    }
    expect(GENRENT_DEMO.users.find((u) => u.key === 'jhony')?.roles).toEqual(['warehouse']);
  });

  it('la secuencia de Genrent arranca en 139', () => {
    expect(GENRENT_DEMO.sequence).toEqual({ prefix: 'SOF-', nextNumber: 139 });
    expect(EMPRESA_PRUEBA.sequence.nextNumber).toBe(1);
  });

  it('las etiquetas de prueba', () => {
    expect(taggedEmail('ana.torres@demo.linkus.pe', 'x1')).toBe('ana.torres.x1@demo.linkus.pe');
    expect(taggedEmail('ana.torres@demo.linkus.pe', undefined)).toBe('ana.torres@demo.linkus.pe');
    expect(taggedSlug('genrent-demo', 'x1')).toBe('genrent-demo-x1');
    expect(taggedName('Genrent (demo)', 'x1')).toBe('Genrent (demo) x1');
  });
});
