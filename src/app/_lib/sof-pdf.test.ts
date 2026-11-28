// E5-H1 · Ruta de descarga del PDF del SOF: 401, 404, 302, 200 con adjunto y cabeceras seguras.
import { describe, expect, it } from 'vitest';

import type { GetSofPdfOutput } from '@/modules/documents';
import type { Ctx } from '@/shared/context';
import { ForbiddenError, NotFoundError } from '@/shared/errors';
import { makeCtx } from '@tests/support/ctx';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';

import { createSofPdfRoute } from './sof-pdf';

const ID = '33333333-3333-4333-8333-333333333333';
const PDF = new TextEncoder().encode('%PDF-1.4 prueba');

function route(options: { ctx?: Ctx | null; output?: GetSofPdfOutput | Error }) {
  const logger = new CapturingLogger();
  const calls: { ctx: Ctx; id: string }[] = [];
  const handler = createSofPdfRoute({
    logger,
    resolveCtx: () => Promise.resolve(options.ctx === undefined ? makeCtx() : options.ctx),
    getPdf: (ctx, id) => {
      calls.push({ ctx, id });
      const output = options.output ?? { kind: 'inline', body: PDF, fileName: 'SOF-0001.pdf' };
      return output instanceof Error ? Promise.reject(output) : Promise.resolve(output);
    },
  });
  const get = (id: string) =>
    handler(new Request(`http://localhost/solicitudes/${id}/pdf`), {
      params: Promise.resolve({ id }),
    });
  return { get, calls, logger };
}

function expectSafeHeaders(response: Response) {
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
}

describe('GET /solicitudes/[id]/pdf', () => {
  it('sin sesión → 401 y no consulta nada', async () => {
    const r = route({ ctx: null });
    const response = await r.get(ID);
    expect(response.status).toBe(401);
    expectSafeHeaders(response);
    expect(r.calls).toHaveLength(0);
  });

  it('un id que no es uuid → 404 sin consultar', async () => {
    const r = route({});
    const response = await r.get('no-es-un-uuid');
    expect(response.status).toBe(404);
    expectSafeHeaders(response);
    expect(r.calls).toHaveLength(0);
  });

  it.each([
    ['no existe o no lo ve', new NotFoundError({ message: 'x' })],
    ['sin permiso de lectura', new ForbiddenError({ message: 'x' })],
  ])('%s → 404', async (_name, error) => {
    const response = await route({ output: error }).get(ID);
    expect(response.status).toBe(404);
    expectSafeHeaders(response);
  });

  it('con archivo vigente → 302 a la URL firmada', async () => {
    const response = await route({
      output: { kind: 'redirect', url: 'https://storage.test/signed?token=abc' },
    }).get(ID);
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('https://storage.test/signed?token=abc');
    expectSafeHeaders(response);
  });

  it('al vuelo → 200 con el PDF como adjunto', async () => {
    const r = route({});
    const response = await r.get(ID);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="SOF-0001.pdf"');
    expect(response.headers.get('Content-Length')).toBe(String(PDF.byteLength));
    expectSafeHeaders(response);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF);
    expect(r.calls[0]?.id).toBe(ID);
  });

  it('el nombre del adjunto no puede romper la cabecera', async () => {
    const response = await route({
      output: { kind: 'inline', body: PDF, fileName: 'SOF"\r\nX-Evil: 1.pdf' },
    }).get(ID);
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="SOF-X-Evil-1.pdf"',
    );
  });

  it('un fallo inesperado → 500 sin detalle y queda en el log', async () => {
    const r = route({ output: new Error('boom con datos internos') });
    const response = await r.get(ID);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('');
    expectSafeHeaders(response);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    expect(r.logger.find('sof pdf download failed')?.level).toBe('error');
  });
});
