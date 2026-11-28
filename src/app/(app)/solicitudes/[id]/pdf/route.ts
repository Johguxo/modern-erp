// Descargar el PDF del SOF (E5-H1): 401 sin sesión, 404 si no lo ve, 302 a la URL firmada o 200 con el
// PDF. Es una lectura: también en solo lectura.
import { productionSofPdfRoute } from '../../../../_lib/sof-pdf-production';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = productionSofPdfRoute();
