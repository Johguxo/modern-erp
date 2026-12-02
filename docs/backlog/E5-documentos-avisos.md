# E5 · Documentos y avisos

### E5-H1 · PDF del SOF
**Criterios de aceptación**
- [x] Plantilla con @react-pdf/renderer: logo y nombre del cliente, número, fecha, solicitante, equipo, centro de costo, motivo, tabla de ítems (revisión vigente), total, bloque de firmas (quién aprobó cada paso y cuándo) y nota si hubo correcciones.
- [x] Se genera en el worker al quedar `approved` (y se regenera si hay correcciones), se guarda con `FileStorage` y se registra en `files`.
- [x] "Descargar PDF" en la pantalla 3 entrega una URL firmada de corta duración; para borradores genera una vista previa al vuelo con marca "BORRADOR".

> Nota (E3-H4): el detalle ya muestra la tarjeta «Documento» con «Descargar PDF» (acción `download_pdf`, deshabilitada). Aquí: conectarla en `IMPLEMENTED_ACTIONS`; es una lectura (`READ_ACTIONS`), así que también funciona en solo lectura.

Estado: en revisión · Issue: [#25](https://github.com/Johguxo/modern-erp/issues/25)

### E5-H2 · Correos de aprobación
**Criterios de aceptación**
- [x] Plantillas React Email en español y con la marca del cliente sobre el adaptador `Mailer` de E1-H3 (Resend). Las plantillas viven en `src/ui/emails`; los módulos pasan id de plantilla y datos.
- [x] Correos: paso pendiente (al asignado, con botón "Revisar y aprobar" que abre `/solicitudes/[id]`), aprobado, rechazado, cambios pedidos (al solicitante), línea corregida (informativo), invitación (de E1).
- [x] Envío asíncrono por la cola `notifications.send-email` con reintentos; el fallo de un correo nunca bloquea la acción del usuario.
- [x] Respeta `tenant_settings.notification_channels`.
- [x] En desarrollo, los correos se ven en Mailpit (http://127.0.0.1:54324), como desde E1-H3.

> Nota (E4-H2a): `decideRequest`/`submitRequest` devuelven el paso `pending` siguiente y el evento `step_pending` trae `assigneeIds` (y `noAssignees` para avisar al admin); encolar el correo con `afterCommit`. `approval_steps.pending_since` sirve para los recordatorios (E5-H3).

> Nota (E4-H4): el evento `line_corrected` trae `data.notifyUserIds` (solicitante y quienes ya firmaron en la ronda, sin quien corrige) para el correo «línea corregida (informativo)»; el paso de reconfirmación avisa con el `step_pending` de siempre. Para la nota de revisión del PDF (E5-H1), leer `request_line_revisions` y `revision` de cada línea.

Estado: en revisión · Issue: [#26](https://github.com/Johguxo/modern-erp/issues/26)

### E5-H3 · Recordatorios
**Criterios de aceptación**
- [x] Job programado cada hora (`approvals.reminders`): pasos `pending` con más de `reminder_hours` (por defecto 24) reciben un recordatorio, como máximo uno cada 24 h.
- [x] Evento `reminder_sent` en la línea de tiempo.

> Nota (E5-H2): el recordatorio reusa la plantilla `approvals.step_pending` con una clave nueva (por ejemplo `reminder/{stepId}/{userId}/{fecha}`) y una regla en `planNotifications`; `approval_steps.pending_since` da la antigüedad. Respeta `notification_channels` igual que los avisos (ADR-010).

Estado: en revisión · Issue: [#27](https://github.com/Johguxo/modern-erp/issues/27)
