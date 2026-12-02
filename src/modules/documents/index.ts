// API pública del módulo documents: PDF y archivos adjuntos.
// Otros módulos y src/app solo importan desde aquí (ADR-001, regla 10).
export type {
  BrandReader,
  FileRepository,
  GenerateSofPdfDeps,
  GetSofPdfDeps,
  NewFile,
  PdfBrand,
  PdfRenderer,
  PdfRenderInput,
  SofSourceReader,
} from './application/ports';
export { generateSofPdf, type GenerateSofPdfOutcome } from './application/generate-sof-pdf';
export { getSofPdf, SIGNED_URL_SECONDS, type GetSofPdfOutput } from './application/get-sof-pdf';
export type { StoredFile } from './domain/file';
export {
  buildSofPdfModel,
  type SofPdfModel,
  type SofSource,
  type SofSourceLine,
  type SofSourceTimelineItem,
  type SofStatus,
} from './domain/sof-pdf';
export {
  createGenerateSofPdfDeps,
  createGetSofPdfDeps,
  type DocumentsExtras,
} from './infrastructure/deps';
export { createRenderPdfJobHandler } from './infrastructure/render-pdf-job-handler';
export { renderPdfPayloadSchema, type RenderPdfPayload } from './contracts/sof-pdf';
