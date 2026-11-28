// Modelo del PDF del SOF (E5-H1): reglas puras que deciden qué se imprime y cómo se entrega. Lo que
// llega (`SofSource`) es una copia plana de lo que `requests` muestra en el detalle; lo que sale
// (`SofPdfModel`) lo dibuja la plantilla de src/ui/pdf. Los montos viajan como texto decimal
// (CLAUDE.md regla 5) y las fechas como ISO 8601 (UTC): el formato lo pone la plantilla.
import { currentPdf, type StoredFile } from './file';

export const SOF_STATUSES = [
  'draft',
  'in_approval',
  'changes_requested',
  'approved',
  'delivered',
  'rejected',
  'cancelled',
] as const;
export type SofStatus = (typeof SOF_STATUSES)[number];

export type Currency = 'PEN' | 'USD';

export interface SofSourceLine {
  readonly lineNo: number;
  readonly productCode: string;
  readonly description: string;
  readonly unit: string;
  /** Texto con 3 decimales. */
  readonly quantity: string;
  /** Texto con 4 decimales. */
  readonly unitPrice: string;
  /** Texto con 2 decimales. */
  readonly subtotal: string;
  readonly equipmentLabel: string | null;
  readonly notes: string | null;
  readonly revision: number;
}

export interface SofSourceTimelineItem {
  /** Tipo del hito tal como lo nombra requests (`step_approved`, `approval`, `line_corrected`…). */
  readonly kind: string;
  /** ISO 8601 (UTC); null si aún no ocurre. */
  readonly at: string | null;
  readonly actorName: string | null;
  readonly comment: string | null;
  readonly stepName: string | null;
  readonly lineNos: readonly number[];
  readonly changeType: 'update' | 'add' | 'remove' | null;
}

export interface SofSource {
  readonly id: string;
  readonly number: string | null;
  readonly status: SofStatus;
  readonly version: number;
  readonly currency: Currency;
  readonly totalAmount: string;
  readonly reason: string | null;
  readonly requesterName: string | null;
  readonly costCenterLabel: string | null;
  readonly equipmentLabel: string | null;
  /** ISO 8601 (UTC). */
  readonly createdAt: string;
  readonly submittedAt: string | null;
  readonly approvedAt: string | null;
  readonly lines: readonly SofSourceLine[];
  readonly timeline: readonly SofSourceTimelineItem[];
}

// ── Entrega ──────────────────────────────────────────────────────────────────────────────────

/** Estados en los que el worker guarda el PDF (los demás solo tienen vista previa al vuelo). */
const STORED_STATUSES: readonly SofStatus[] = ['approved', 'delivered'];

export const isStoredStatus = (status: SofStatus): boolean => STORED_STATUSES.includes(status);

export type DeliveryPlan =
  { readonly mode: 'signed_url'; readonly file: StoredFile } | { readonly mode: 'on_the_fly' };

/**
 * Cómo se entrega la descarga: redirección a la URL firmada si el estado es final y hay un archivo
 * de la versión vigente; en cualquier otro caso se genera al vuelo.
 */
export function deliveryFor(
  request: Pick<SofSource, 'status' | 'version'>,
  files: readonly StoredFile[],
): DeliveryPlan {
  if (!isStoredStatus(request.status)) return { mode: 'on_the_fly' };
  const file = currentPdf(files, request.version);
  return file ? { mode: 'signed_url', file } : { mode: 'on_the_fly' };
}

// ── Marca de agua ────────────────────────────────────────────────────────────────────────────

export type Watermark = 'draft' | 'rejected' | 'cancelled';

export function watermarkFor(status: SofStatus): Watermark | null {
  switch (status) {
    case 'draft':
    case 'in_approval':
    case 'changes_requested':
      return 'draft';
    case 'rejected':
      return 'rejected';
    case 'cancelled':
      return 'cancelled';
    case 'approved':
    case 'delivered':
      return null;
  }
}

// ── Firmas y correcciones ────────────────────────────────────────────────────────────────────

export interface Signature {
  readonly stepName: string;
  readonly state: 'signed' | 'pending';
  /** Quién firmó; null mientras está pendiente. */
  readonly actorName: string | null;
  /** ISO 8601 (UTC); null mientras está pendiente. */
  readonly at: string | null;
  /** Aprobación parcial de un paso con regla «todos»: el paso sigue abierto. */
  readonly partial: boolean;
}

const ROUND_START = new Set(['submitted', 'resubmitted']);

/**
 * Firmas de la ronda vigente: las aprobaciones (y firmas parciales) desde el último envío y, como
 * «Pendiente», los pasos que aún no firman. Las rondas anteriores no se muestran.
 */
export function signaturesOf(timeline: readonly SofSourceTimelineItem[]): Signature[] {
  let start = 0;
  timeline.forEach((item, index) => {
    if (ROUND_START.has(item.kind)) start = index + 1;
  });
  const signatures: Signature[] = [];
  for (const item of timeline.slice(start)) {
    if (item.stepName === null) continue;
    if (item.kind === 'step_approved' || item.kind === 'step_signed') {
      signatures.push({
        stepName: item.stepName,
        state: 'signed',
        actorName: item.actorName,
        at: item.at,
        partial: item.kind === 'step_signed',
      });
    } else if (item.kind === 'approval') {
      signatures.push({
        stepName: item.stepName,
        state: 'pending',
        actorName: null,
        at: null,
        partial: false,
      });
    }
  }
  return signatures;
}

export interface Correction {
  readonly lineNo: number | null;
  readonly changeType: 'update' | 'add' | 'remove' | null;
  readonly reason: string;
  readonly actorName: string | null;
  /** ISO 8601 (UTC). */
  readonly at: string | null;
}

/** Correcciones de todas las rondas, en orden; solo el motivo (no el valor anterior). */
export function correctionsOf(timeline: readonly SofSourceTimelineItem[]): Correction[] {
  return timeline
    .filter((item) => item.kind === 'line_corrected')
    .map((item) => ({
      lineNo: item.lineNos[0] ?? null,
      changeType: item.changeType,
      reason: item.comment ?? '',
      actorName: item.actorName,
      at: item.at,
    }));
}

// ── Modelo ───────────────────────────────────────────────────────────────────────────────────

export interface SofPdfLine extends SofSourceLine {
  /** Solo se muestra «rev. N» desde la segunda revisión. */
  readonly revisionLabel: number | null;
}

export interface SofPdfModel {
  readonly number: string | null;
  readonly status: SofStatus;
  readonly currency: Currency;
  readonly totalAmount: string;
  readonly reason: string | null;
  readonly requesterName: string | null;
  readonly costCenterLabel: string | null;
  readonly equipmentLabel: string | null;
  readonly createdAt: string;
  readonly submittedAt: string | null;
  readonly approvedAt: string | null;
  readonly watermark: Watermark | null;
  readonly lines: readonly SofPdfLine[];
  readonly signatures: readonly Signature[];
  readonly corrections: readonly Correction[];
}

export function buildSofPdfModel(source: SofSource): SofPdfModel {
  return {
    number: source.number,
    status: source.status,
    currency: source.currency,
    totalAmount: source.totalAmount,
    reason: source.reason,
    requesterName: source.requesterName,
    costCenterLabel: source.costCenterLabel,
    equipmentLabel: source.equipmentLabel,
    createdAt: source.createdAt,
    submittedAt: source.submittedAt,
    approvedAt: source.approvedAt,
    watermark: watermarkFor(source.status),
    lines: [...source.lines]
      .sort((a, b) => a.lineNo - b.lineNo)
      .map((line) => ({ ...line, revisionLabel: line.revision > 1 ? line.revision : null })),
    signatures: signaturesOf(source.timeline),
    corrections: correctionsOf(source.timeline),
  };
}
