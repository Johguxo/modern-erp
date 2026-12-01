// Descarga de la plantilla de stock inicial (E6-H2): 401 sin sesión, 404 sin inventory.manage.
import { stockTemplateSpec } from '../../../../_lib/import-template';
import { productionTemplateRoute } from '../../../../_lib/import-template-production';

export const GET = productionTemplateRoute(stockTemplateSpec());
