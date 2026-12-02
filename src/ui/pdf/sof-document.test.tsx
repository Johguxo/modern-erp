// E5-H1 · Plantilla del PDF del SOF: texto del árbol (fechas en la zona del tenant, dinero, marca de
// agua, firmas, correcciones) y un render real con cabecera %PDF.
import type { ReactNode } from 'react';
import { isValidElement } from 'react';
import { describe, expect, it } from 'vitest';

import { buildSofPdfModel, type SofSource } from '@/modules/documents';

import { sofPdfRenderer } from './render-sof-pdf';
import { sofDocument } from './sof-document';

const source: SofSource = {
  id: 'r1',
  number: 'SOF-0143',
  status: 'approved',
  version: 2,
  currency: 'PEN',
  totalAmount: '1860.50',
  reason: 'Mantenimiento de la grúa',
  requesterName: 'Ana Pérez',
  costCenterLabel: 'Obra norte',
  equipmentLabel: 'GEN-045 · Generador',
  // 02:30 UTC del 21 de noviembre es el 20 de noviembre a las 21:30 en Lima.
  createdAt: '2026-11-21T02:30:00.000Z',
  submittedAt: '2026-11-21T03:00:00.000Z',
  approvedAt: '2026-11-22T15:00:00.000Z',
  lines: [
    {
      lineNo: 1,
      productCode: 'FIL-1',
      description: 'Filtro de aceite',
      unit: 'UND',
      quantity: '2.000',
      unitPrice: '12.5000',
      subtotal: '25.00',
      equipmentLabel: null,
      notes: 'Urgente',
      revision: 1,
    },
    {
      lineNo: 2,
      productCode: 'PER-2',
      description: 'Perno',
      unit: 'UND',
      quantity: '5.500',
      unitPrice: '3.3333',
      subtotal: '18.33',
      equipmentLabel: 'EQ-1 · Grúa',
      notes: null,
      revision: 3,
    },
  ],
  timeline: [
    {
      kind: 'submitted',
      at: null,
      actorName: null,
      comment: null,
      stepName: null,
      lineNos: [],
      changeType: null,
    },
    {
      kind: 'step_approved',
      at: '2026-11-21T14:00:00.000Z',
      actorName: 'Beto Ruiz',
      comment: null,
      stepName: 'Almacén',
      lineNos: [],
      changeType: null,
    },
    {
      kind: 'line_corrected',
      at: '2026-11-21T15:00:00.000Z',
      actorName: 'Carla Soto',
      comment: 'Precio actualizado por proveedor',
      stepName: null,
      lineNos: [2],
      changeType: 'update',
    },
    {
      kind: 'approval',
      at: null,
      actorName: null,
      comment: null,
      stepName: 'Gerencia local',
      lineNos: [],
      changeType: null,
    },
  ],
};

/** Texto de todas las hojas del árbol, en orden. */
function textOf(node: ReactNode): string[] {
  if (node === null || node === undefined || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap((child: ReactNode) => textOf(child));
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return [];
}

const props = (overrides: Partial<SofSource> = {}) => ({
  model: buildSofPdfModel({ ...source, ...overrides }),
  brand: { name: 'Genrent', primaryColor: '#0B5CD5', logo: null },
  timezone: 'America/Lima',
  generatedAt: new Date('2026-11-23T01:00:00.000Z'),
});

const allText = (overrides: Partial<SofSource> = {}) =>
  textOf(sofDocument(props(overrides))).join(' | ');

describe('sofDocument · texto', () => {
  it('lleva marca, número, solicitante, centro de costo, equipo y motivo', () => {
    const text = allText();
    for (const expected of [
      'Genrent',
      'SOF-0143',
      'Ana Pérez',
      'Obra norte',
      'GEN-045 · Generador',
      'Mantenimiento de la grúa',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('muestra las fechas en la zona del tenant (Lima), no en UTC', () => {
    const text = allText();
    expect(text).toMatch(/20 nov/);
    expect(text).not.toMatch(/21 nov 2026, 2:30/);
  });

  it('formatea el dinero y las cantidades sin pasar por number', () => {
    const text = allText();
    expect(text).toContain('1,860.50');
    expect(text).toContain('12.50');
    expect(text).toContain('3.3333');
    expect(text).toContain('5.5');
    expect(text).not.toContain('5.500');
  });

  it('marca «rev. N» desde la segunda revisión', () => {
    const text = allText();
    expect(text).toContain('rev. 3');
    expect(text).not.toContain('rev. 1');
  });

  it('incluye las firmas, el pendiente y la nota de correcciones', () => {
    const text = allText();
    expect(text).toContain('Almacén');
    expect(text).toContain('Aprobado por Beto Ruiz');
    expect(text).toContain('Gerencia local');
    expect(text).toContain('Pendiente');
    expect(text).toContain('Línea 2 modificada: Precio actualizado por proveedor');
    expect(text).not.toContain('12.5000 →');
  });

  it('no muestra la nota de correcciones si no hubo', () => {
    const text = allText({ timeline: [] });
    expect(text).not.toContain('Correcciones');
    expect(text).not.toContain('Firmas');
  });

  it.each([
    ['approved', null],
    ['delivered', null],
    ['draft', 'BORRADOR'],
    ['in_approval', 'BORRADOR'],
    ['changes_requested', 'BORRADOR'],
    ['rejected', 'RECHAZADO'],
    ['cancelled', 'ANULADO'],
  ] as const)('marca de agua en %s: %s', (status, mark) => {
    const text = allText({ status });
    for (const word of ['BORRADOR', 'RECHAZADO', 'ANULADO']) {
      expect(text.includes(word)).toBe(word === mark);
    }
  });

  it('un borrador sin número dice «Borrador»', () => {
    expect(allText({ status: 'draft', number: null })).toContain('Borrador');
  });
});

describe('sofPdfRenderer', () => {
  it('genera un PDF real (cabecera %PDF) con y sin marca de agua', async () => {
    for (const status of ['approved', 'draft'] as const) {
      const bytes = await sofPdfRenderer.render(props({ status }));
      expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe('%PDF-');
      expect(bytes.byteLength).toBeGreaterThan(1000);
    }
  });

  it('acepta un logo PNG', async () => {
    // PNG de 1x1 píxel.
    const png = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      ),
      (c) => c.charCodeAt(0),
    );
    const bytes = await sofPdfRenderer.render({
      ...props(),
      brand: { name: 'Genrent', primaryColor: null, logo: { bytes: png, format: 'png' } },
    });
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe('%PDF-');
  });
});
