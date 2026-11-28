// Composición de documents (E5-H1, ADR-009): lo que la web y el worker comparten para generar y
// descargar el PDF del SOF. Vive fuera de src/app porque el worker no puede importar de ahí. Es el
// único lugar que une documents con requests (el SOF), approvals (la línea de tiempo), identity (la
// marca) y la plantilla de src/ui/pdf; `requests` solo ve el puerto PdfScheduler (ADR-008).
import type { DbExecutor } from '@/db';
import { createApprovalEngine } from '@/modules/approvals';
import {
  createGenerateSofPdfDeps,
  type BrandReader,
  type DocumentsExtras,
  type PdfBrand,
  type PdfRenderer,
  type SofSource,
  type SofSourceReader,
} from '@/modules/documents';
import { createSettingsDeps, getCompanyBrand } from '@/modules/identity';
import {
  createGetRequestDetailDeps,
  getRequestDetail,
  type PdfScheduler,
  type RequestDetail,
} from '@/modules/requests';
import { cryptoIdGenerator } from '@/shared/adapters/crypto-id-generator';
import { createSupabaseFileStorage } from '@/shared/adapters/supabase-file-storage';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';
import type { Clock } from '@/shared/ports/clock';
import type { AfterCommit } from '@/shared/ports/after-commit';
import type { FileStorage, PublicFileStorage } from '@/shared/ports/file-storage';
import type { JobQueue } from '@/shared/ports/job-queue';
import type { Logger } from '@/shared/ports/logger';

/** Bucket privado de los PDF (supabase/config.toml; en producción se crea desde el Dashboard). */
export const DOCUMENTS_BUCKET = 'documents';
/** Bucket público de los logos (E1-H5): de ahí se leen los bytes del logo para el PDF. */
const BRAND_BUCKET = 'brand-assets';

let documentsStorage: FileStorage | undefined;
let brandStorage: PublicFileStorage | undefined;

/** Perezosos: `next build` y las pruebas compilan sin .env.local. */
export function getDocumentsStorage(): FileStorage {
  documentsStorage ??= createSupabaseFileStorage({
    bucket: DOCUMENTS_BUCKET,
    // Privado y con ruta fija por versión: la caché es corta para no servir un PDF revocado.
    cacheControlSeconds: 60,
  });
  return documentsStorage;
}

function getBrandStorage(): PublicFileStorage {
  brandStorage ??= createSupabaseFileStorage({ bucket: BRAND_BUCKET, cacheControlSeconds: 31536000 });
  return brandStorage;
}

/**
 * La plantilla se carga al primer render: @react-pdf/renderer es pesado y el arranque del worker y
 * de la web no debe pagarlo (ni fallar por él antes de validar el entorno).
 */
const lazyPdfRenderer: PdfRenderer = {
  async render(input) {
    const { sofPdfRenderer } = await import('@/ui/pdf/render-sof-pdf');
    return sofPdfRenderer.render(input);
  },
};

// ── El SOF ───────────────────────────────────────────────────────────────────────────────────

/** Copia plana del detalle de requests: lo único que documents sabe de un SOF. */
export function toSofSource(detail: RequestDetail): SofSource {
  return {
    id: detail.id,
    number: detail.number,
    status: detail.status,
    version: detail.version,
    currency: detail.currency,
    totalAmount: detail.totalAmount,
    reason: detail.reason,
    requesterName: detail.requesterName,
    costCenterLabel: detail.costCenterLabel,
    equipmentLabel: detail.equipmentLabel,
    createdAt: detail.createdAt,
    submittedAt: detail.submittedAt,
    approvedAt: detail.approvedAt,
    lines: detail.lines.map((line) => ({
      lineNo: line.lineNo,
      productCode: line.productCode,
      description: line.description,
      unit: line.unit,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      subtotal: line.subtotal,
      equipmentLabel: line.equipmentLabel,
      notes: line.notes,
      revision: line.revision,
    })),
    timeline: detail.timeline.map((item) => ({
      kind: item.kind,
      at: item.at,
      actorName: item.actorName,
      comment: item.comment,
      stepName: item.stepName,
      lineNos: item.lineNos,
      changeType: item.changeType,
    })),
  };
}

function sofSourceReader(
  tx: DbExecutor,
  shared: { readonly clock: Clock; readonly logger: Logger },
): SofSourceReader {
  return {
    async load(ctx, requestId) {
      const engine = createApprovalEngine(tx, shared);
      const detail = await getRequestDetail(
        ctx,
        { id: requestId },
        createGetRequestDetailDeps(tx, {
          client: UNKNOWN_CLIENT,
          assignments: engine.assignments,
          timeline: engine.timeline,
        }),
      );
      return toSofSource(detail);
    },
  };
}

// ── La marca ─────────────────────────────────────────────────────────────────────────────────

type LogoFormat = 'png' | 'jpg';

/** @react-pdf/renderer solo admite PNG y JPG; el WebP (que acepta la subida) se omite. */
function logoFormatOf(path: string): LogoFormat | 'unsupported' {
  if (path.endsWith('.png')) return 'png';
  if (path.endsWith('.jpg')) return 'jpg';
  return 'unsupported';
}

function brandReader(
  tx: DbExecutor,
  deps: { readonly logger: Logger; readonly storage: PublicFileStorage },
): BrandReader {
  return {
    async load(ctx): Promise<PdfBrand> {
      const brand = await getCompanyBrand(
        ctx,
        createSettingsDeps(tx, {
          storage: deps.storage,
          ids: cryptoIdGenerator,
          logger: deps.logger,
          client: UNKNOWN_CLIENT,
          afterCommit: () => undefined,
        }),
      );
      const base = { name: brand.displayName, primaryColor: brand.primaryColor };
      if (!brand.logoPath) return { ...base, logo: null };

      const format = logoFormatOf(brand.logoPath);
      if (format === 'unsupported') {
        deps.logger.info({ tenantId: ctx.tenantId }, 'pdf logo omitted: format not supported');
        return { ...base, logo: null };
      }
      try {
        const bytes = await deps.storage.get({ tenantId: ctx.tenantId, key: brand.logoPath });
        return { ...base, logo: bytes ? { bytes, format } : null };
      } catch (error) {
        // El logo es un adorno: sin él el PDF sale igual.
        deps.logger.warn({ err: error, tenantId: ctx.tenantId }, 'pdf logo omitted: read failed');
        return { ...base, logo: null };
      }
    },
  };
}

// ── Extras y scheduler ───────────────────────────────────────────────────────────────────────

/** Todo lo que documents necesita sobre la transacción `tx` (web y worker). */
export function documentsExtras(
  tx: DbExecutor,
  shared: { readonly clock: Clock; readonly logger: Logger },
  overrides: Partial<Pick<DocumentsExtras, 'storage'>> & { brandStorage?: PublicFileStorage } = {},
): DocumentsExtras {
  return {
    source: sofSourceReader(tx, shared),
    brand: brandReader(tx, {
      logger: shared.logger,
      storage: overrides.brandStorage ?? getBrandStorage(),
    }),
    renderer: lazyPdfRenderer,
    storage: overrides.storage ?? getDocumentsStorage(),
    clock: shared.clock,
    logger: shared.logger,
  };
}

/** Dependencias del worker para generar el PDF. */
export function generateSofPdfDeps(
  tx: DbExecutor,
  shared: { readonly clock: Clock; readonly logger: Logger },
) {
  return createGenerateSofPdfDeps(tx, documentsExtras(tx, shared));
}

/** Ventana de deduplicación del job (la clave ya incluye la versión del documento). */
const DEDUP_SECONDS = 3600;

/**
 * PdfScheduler de `requests`: encola `documents.render-pdf` después del commit (afterCommit). Si
 * el proceso muere entre el commit y el encolado, la descarga cubre el hueco generando al vuelo.
 */
export function createPdfScheduler(deps: {
  readonly afterCommit: AfterCommit;
  readonly queue: JobQueue;
}): PdfScheduler {
  return {
    schedule(ctx, { requestId, version }) {
      deps.afterCommit(async () => {
        await deps.queue.enqueue(
          'documents.render-pdf',
          { tenantId: ctx.tenantId, userId: ctx.userId, requestId, version },
          { singletonKey: `pdf:${requestId}:${version}`, singletonSeconds: DEDUP_SECONDS },
        );
      });
    },
  };
}
