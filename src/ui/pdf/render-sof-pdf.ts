// Renderer del PDF del SOF (E5-H1): implementa el puerto PdfRenderer de documents con
// @react-pdf/renderer. Solo servidor (Node): la web y el worker lo importan por la composición.
import { Font, renderToBuffer } from '@react-pdf/renderer';

import type { PdfRenderer } from '@/modules/documents';

import { sofDocument } from './sof-document';

// Sin guiones automáticos: una palabra larga (un código) se parte, no se hifeniza.
Font.registerHyphenationCallback((word) => [word]);

export const sofPdfRenderer: PdfRenderer = {
  async render(input) {
    const buffer = await renderToBuffer(sofDocument(input));
    return new Uint8Array(buffer);
  },
};
