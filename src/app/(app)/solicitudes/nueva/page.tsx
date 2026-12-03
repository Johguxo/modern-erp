import { requirePageAccess } from '../../../_lib/session';
import { EditorHeader } from '../_editor/editor-header';
import { loadEditorData } from '../_editor/load-editor-data';
import { RequestEditor } from '../_editor/request-editor';

// Nuevo SOF (E3-H2). Sin requests.create → 404 (no revela que existe).
export default async function NewRequestPage() {
  const { ctx, email } = await requirePageAccess('/solicitudes/nueva');

  const data = await loadEditorData(ctx);
  return (
    <>
      <EditorHeader mode="new" />
      <RequestEditor
        initial={null}
        costCenters={data.costCenters}
        equipment={data.equipment}
        route={data.route}
        currency={data.currency}
        requesterEmail={email}
        readOnly={ctx.readOnly}
      />
    </>
  );
}
