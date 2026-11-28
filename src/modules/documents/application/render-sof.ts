// Arma el PDF de un SOF con la marca del tenant (lo usan el worker y la descarga al vuelo).
import type { Ctx } from '@/shared/context';

import { buildSofPdfModel, type SofSource } from '../domain/sof-pdf';

import type { GenerateSofPdfDeps } from './ports';

export async function renderSof(
  ctx: Ctx,
  source: SofSource,
  deps: Pick<GenerateSofPdfDeps, 'brand' | 'renderer' | 'clock'>,
): Promise<Uint8Array> {
  const brand = await deps.brand.load(ctx);
  return deps.renderer.render({
    model: buildSofPdfModel(source),
    brand,
    timezone: ctx.timezone,
    generatedAt: deps.clock.now(),
  });
}
