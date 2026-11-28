// E5-H1 · Reglas puras del PDF del SOF: marca de agua, entrega, firmas, correcciones y vigencia.
import { describe, expect, it } from 'vitest';

import { currentPdf, isFresh, pdfDownloadName, pdfKey, type StoredFile } from './file';
import {
  buildSofPdfModel,
  correctionsOf,
  deliveryFor,
  signaturesOf,
  watermarkFor,
  type SofSource,
  type SofSourceTimelineItem,
  type SofStatus,
} from './sof-pdf';

const item = (
  kind: string,
  overrides: Partial<SofSourceTimelineItem> = {},
): SofSourceTimelineItem => ({
  kind,
  at: '2026-11-20T15:00:00.000Z',
  actorName: null,
  comment: null,
  stepName: null,
  lineNos: [],
  changeType: null,
  ...overrides,
});

const file = (version: number | null, createdAt: string, kind: 'pdf' | 'import' = 'pdf') =>
  ({
    id: `f-${version}-${createdAt}`,
    tenantId: 't',
    entityType: 'request',
    entityId: 'r',
    kind,
    storagePath: `request/r/sof-v${version}.pdf`,
    mimeType: 'application/pdf',
    sizeBytes: 10,
    sourceVersion: version,
    createdAt: new Date(createdAt),
  }) satisfies StoredFile;

describe('watermarkFor', () => {
  it.each<[SofStatus, string | null]>([
    ['draft', 'draft'],
    ['in_approval', 'draft'],
    ['changes_requested', 'draft'],
    ['rejected', 'rejected'],
    ['cancelled', 'cancelled'],
    ['approved', null],
    ['delivered', null],
  ])('%s → %s', (status, expected) => {
    expect(watermarkFor(status)).toBe(expected);
  });
});

describe('file', () => {
  it('pdfKey incluye la versión', () => {
    expect(pdfKey('abc', 3)).toBe('request/abc/sof-v3.pdf');
  });

  it('isFresh compara con la versión actual', () => {
    expect(isFresh({ sourceVersion: 2 }, 2)).toBe(true);
    expect(isFresh({ sourceVersion: 1 }, 2)).toBe(false);
    expect(isFresh({ sourceVersion: null }, 2)).toBe(false);
  });

  it('currentPdf elige el más reciente de la versión vigente y descarta otras clases', () => {
    const files = [
      file(2, '2026-11-20T10:00:00Z'),
      file(2, '2026-11-20T11:00:00Z'),
      file(1, '2026-11-21T10:00:00Z'),
      file(2, '2026-11-22T10:00:00Z', 'import'),
    ];
    expect(currentPdf(files, 2)?.createdAt.toISOString()).toBe('2026-11-20T11:00:00.000Z');
    expect(currentPdf(files, 3)).toBeNull();
  });

  it('pdfDownloadName usa el número y limpia caracteres raros', () => {
    expect(pdfDownloadName('SOF-0143')).toBe('SOF-0143.pdf');
    expect(pdfDownloadName('SOF 01/43')).toBe('SOF-01-43.pdf');
    expect(pdfDownloadName(null)).toBe('SOF-borrador.pdf');
  });
});

describe('deliveryFor', () => {
  const files = [file(2, '2026-11-20T10:00:00Z')];

  it('estado final con archivo vigente → URL firmada', () => {
    expect(deliveryFor({ status: 'approved', version: 2 }, files).mode).toBe('signed_url');
    expect(deliveryFor({ status: 'delivered', version: 2 }, files).mode).toBe('signed_url');
  });

  it('archivo de otra versión o sin archivo → al vuelo', () => {
    expect(deliveryFor({ status: 'approved', version: 3 }, files).mode).toBe('on_the_fly');
    expect(deliveryFor({ status: 'approved', version: 2 }, []).mode).toBe('on_the_fly');
  });

  it.each<SofStatus>(['draft', 'in_approval', 'changes_requested', 'rejected', 'cancelled'])(
    '%s → al vuelo aunque haya archivo',
    (status) => {
      expect(deliveryFor({ status, version: 2 }, files).mode).toBe('on_the_fly');
    },
  );
});

describe('signaturesOf', () => {
  it('toma solo la ronda vigente (desde el último envío)', () => {
    const timeline = [
      item('created'),
      item('submitted'),
      item('step_approved', { stepName: 'Almacén', actorName: 'Ana' }),
      item('changes_requested'),
      item('resubmitted'),
      item('step_approved', { stepName: 'Almacén', actorName: 'Beto', at: '2026-11-22T10:00:00Z' }),
      item('step_signed', { stepName: 'Gerencia', actorName: 'Carla' }),
      item('approval', { stepName: 'Gerencia', at: null }),
    ];
    const signatures = signaturesOf(timeline);
    expect(signatures.map((s) => [s.stepName, s.state, s.actorName, s.partial])).toEqual([
      ['Almacén', 'signed', 'Beto', false],
      ['Gerencia', 'signed', 'Carla', true],
      ['Gerencia', 'pending', null, false],
    ]);
  });

  it('ignora pasos sin nombre (línea de respaldo de un borrador)', () => {
    expect(signaturesOf([item('created'), item('approval', { at: null })])).toEqual([]);
  });
});

describe('correctionsOf', () => {
  it('reúne las correcciones de todas las rondas con su motivo', () => {
    const timeline = [
      item('submitted'),
      item('line_corrected', {
        comment: 'Precio actualizado',
        lineNos: [2],
        changeType: 'update',
        actorName: 'Ana',
      }),
      item('resubmitted'),
      item('line_corrected', { comment: null, lineNos: [], changeType: 'add' }),
    ];
    expect(correctionsOf(timeline)).toEqual([
      {
        lineNo: 2,
        changeType: 'update',
        reason: 'Precio actualizado',
        actorName: 'Ana',
        at: '2026-11-20T15:00:00.000Z',
      },
      {
        lineNo: null,
        changeType: 'add',
        reason: '',
        actorName: null,
        at: '2026-11-20T15:00:00.000Z',
      },
    ]);
  });
});

describe('buildSofPdfModel', () => {
  const source: SofSource = {
    id: 'r',
    number: 'SOF-0001',
    status: 'approved',
    version: 3,
    currency: 'PEN',
    totalAmount: '125.00',
    reason: 'Mantenimiento',
    requesterName: 'Ana',
    costCenterLabel: 'Obra norte',
    equipmentLabel: 'EQ-1 · Grúa',
    createdAt: '2026-11-20T10:00:00.000Z',
    submittedAt: '2026-11-20T11:00:00.000Z',
    approvedAt: '2026-11-21T11:00:00.000Z',
    lines: [
      {
        lineNo: 2,
        productCode: 'PER-2',
        description: 'Perno',
        unit: 'UND',
        quantity: '5.000',
        unitPrice: '3.3333',
        subtotal: '16.67',
        equipmentLabel: null,
        notes: null,
        revision: 2,
      },
      {
        lineNo: 1,
        productCode: 'FIL-1',
        description: 'Filtro',
        unit: 'UND',
        quantity: '2.000',
        unitPrice: '12.5000',
        subtotal: '25.00',
        equipmentLabel: null,
        notes: null,
        revision: 1,
      },
    ],
    timeline: [item('submitted'), item('step_approved', { stepName: 'Almacén', actorName: 'Ana' })],
  };

  it('ordena las líneas, marca revisiones desde la segunda y sin marca de agua si está aprobado', () => {
    const model = buildSofPdfModel(source);
    expect(model.lines.map((l) => [l.lineNo, l.revisionLabel])).toEqual([
      [1, null],
      [2, 2],
    ]);
    expect(model.watermark).toBeNull();
    expect(model.signatures).toHaveLength(1);
    expect(model.totalAmount).toBe('125.00');
  });

  it('un borrador lleva marca de agua', () => {
    expect(buildSofPdfModel({ ...source, status: 'draft' }).watermark).toBe('draft');
  });
});
