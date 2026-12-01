# ADR-010 – Avisos por correo de las aprobaciones

**Fecha:** 29 nov 2026 · **Estado:** aceptada

## Contexto
E5-H2 pide avisar por correo cuando un paso queda pendiente y cuando la solicitud se aprueba, se rechaza, se piden cambios o se corrige una línea. El envío debe ir por la cola `notifications.send-email`, con reintentos, y el fallo de un correo nunca puede bloquear la acción del usuario. `requests` y `approvals` no pueden depender de un módulo de avisos (ADR-001 y ADR-008), y el worker no puede importar de `src/app` (ADR-009).

## Decisión
1. **Módulo `notifications`.** Decide qué correo sale y a quién (`planNotifications`, puro) y lo envía (`sendRequestNotifications`). Las plantillas viven en `src/ui/emails` y son el único lugar que importa `react-email` (ADR-003).
2. **Puerto `RequestNotifier.notify(ctx, {requestId, eventIds})` en `requests`**, igual que `PdfScheduler`. Lo llaman `submitRequest`, `decideRequest` y `correctLine` con los ids de los eventos que el motor acaba de escribir. `start`, `decide` y `record` devuelven `eventIds` (ADR-008 §2). `requests` no sabe qué significa cada evento. El valor por defecto lanza un error, para que olvidar la conexión no pase en silencio.
3. **Encolado con `afterCommit`**, no en la misma transacción. Si encolar falla, se registra un `warn` y la acción del usuario sigue en pie. Riesgo aceptado: si el proceso muere entre el commit y el encolado, el aviso se pierde. Los recordatorios (E5-H3) lo cubren. Una outbox transaccional queda como mejora futura.
4. **El payload solo lleva ids** (`tenantId`, `userId`, `requestId`, `eventIds`), sin correos ni textos en `pgboss`. `singletonKey: notify:{eventIds[0]}`. El worker resuelve todo al enviar: canales, eventos (filtrados por tenant y solicitud), resumen del SOF (con la composición de lectura), contactos activos del tenant, marca y enlaces absolutos desde `APP_URL`. A quien se desactiva entre el commit y el envío no le llega nada.
5. **Qué sale:**
   - paso pendiente → asignados («Revisar y aprobar»; incluye la reconfirmación);
   - paso sin asignados → miembros con `approval_policies.manage`;
   - aprobado, rechazado o cambios pedidos → solicitante;
   - línea corregida → `notifyUserIds`, sin quien corrigió;
   - recordatorio (E5-H3, ADR-011) → asignados que aún no deciden, con la plantilla del paso pendiente y el asunto «Recordatorio: …»;
   - la anulación y la entrega (E6-H3) no envían correo en el MVP.
6. **Idempotencia y reintentos.** Cada correo lleva su clave `{tipo}/{stepId|eventId}/{userId}` (el recordatorio suma la fecha UTC: `reminder/{stepId}/{userId}/{fecha}`), que viaja como `idempotencyKey` de Resend. La cola tiene 5 reintentos, cada 60 s y con backoff. Si falla un destinatario, se intenta con los demás y el error se relanza al final solo si es reintentable (`MailSendError.retryable`). Los `DomainError`, los payloads inválidos y los errores no reintentables se registran y terminan.
7. **Preferencias.** `tenant_settings.notification_channels` es un `text[]` de códigos (`email`; `whatsapp` y `teams` reservados). Solo gobierna los avisos de aprobación; un valor vacío o inválido no envía nada. La invitación y la recuperación de contraseña salen siempre.
8. **Invitación.** Sale directa con `afterCommit` y no por la cola, para que el token en claro no quede guardado en `pgboss`. «Reenviar invitación» funciona como reintento.

## Consecuencias
- Un canal nuevo (WhatsApp, Teams) es otra rama del caso de uso, sin tocar `requests`. Un correo nuevo, como el de anulación o el recordatorio de E5-H3, es otra regla en `planNotifications` y otra plantilla.
- El enlace del correo abre el SOF solo si hay sesión con la empresa correcta. Volver al SOF después del login (`?next=`) queda para una historia aparte (ADR-006).
- **Producción:**
  - dominio verificado en Resend (SPF, DKIM y DMARC);
  - el worker necesita `RESEND_API_KEY`, `MAIL_FROM` y `APP_URL`.
- **Riesgos aceptados:**
  - el worker prepara y envía dentro de la transacción del tenant, así que la conexión queda abierta durante las llamadas a Resend; separar «preparar» y «enviar» queda como mejora si crece el volumen;
  - el correo muestra el estado del SOF al momento de enviarse, no el del evento; si un reintento arma un correo distinto con la misma clave, Resend responde 409 `invalid_idempotent_request` y ese correo se omite con un `warn` (evita duplicados).
- **Sin cubrir en el MVP:**
  - rebotes: no hay webhook ni lista de supresión;
  - historial de envíos: no se guarda; solo quedan los logs y el panel de Resend.
