// Descarga del PDF del SOF (E5-H1): GET /solicitudes/[id]/pdf. Una lectura: funciona en solo lectura
// (ADR-006). Respuestas, todas con `Cache-Control: no-store` y `nosniff`:
//   401 sin sesión · 404 si el id no es válido o el usuario no ve el SOF (no revela que existe) ·
//   302 a la URL firmada (60 s) si hay archivo vigente · 200 con el PDF como adjunto en otro caso ·
//   500 sin detalle técnico si algo falla de verdad (se registra).
import type { GetSofPdfOutput } from '@/modules/documents';
import { getSofPdfInputSchema } from '@/modules/documents/contracts';
import type { Ctx } from '@/shared/context';
import { isDomainError } from '@/shared/errors';
import type { Logger } from '@/shared/ports/logger';
import { REQUEST_ID_HEADER } from '@/shared/request-id';

const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } as const;

export interface SofPdfRouteDeps {
  readonly resolveCtx: () => Promise<Ctx | null>;
  readonly getPdf: (ctx: Ctx, id: string) => Promise<GetSofPdfOutput>;
  readonly logger: Logger;
}

const empty = (status: number, requestId?: string) =>
  new Response(null, {
    status,
    headers: requestId ? { ...BASE_HEADERS, [REQUEST_ID_HEADER]: requestId } : BASE_HEADERS,
  });

/** Una cabecera `filename` segura: sin comillas, saltos de línea ni caracteres fuera de ASCII. */
function asciiFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, '-');
}

export function createSofPdfRoute(deps: SofPdfRouteDeps) {
  return async function GET(
    _request: Request,
    context: { params: Promise<{ id: string }> },
  ): Promise<Response> {
    const ctx = await deps.resolveCtx();
    if (!ctx) return empty(401);

    const parsed = getSofPdfInputSchema.safeParse(await context.params);
    if (!parsed.success) return empty(404, ctx.requestId);

    try {
      const output = await deps.getPdf(ctx, parsed.data.id);
      if (output.kind === 'redirect') {
        return new Response(null, {
          status: 302,
          headers: { ...BASE_HEADERS, [REQUEST_ID_HEADER]: ctx.requestId, Location: output.url },
        });
      }
      return new Response(Buffer.from(output.body), {
        status: 200,
        headers: {
          ...BASE_HEADERS,
          [REQUEST_ID_HEADER]: ctx.requestId,
          'Content-Type': 'application/pdf',
          'Content-Length': String(output.body.byteLength),
          'Content-Disposition': `attachment; filename="${asciiFileName(output.fileName)}"`,
        },
      });
    } catch (error) {
      // Sin permiso de lectura o SOF ajeno: 404, como el detalle.
      if (isDomainError(error) && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN')) {
        return empty(404, ctx.requestId);
      }
      deps.logger.error(
        { err: error, requestId: ctx.requestId, tenantId: ctx.tenantId },
        'sof pdf download failed',
      );
      return empty(500, ctx.requestId);
    }
  };
}
