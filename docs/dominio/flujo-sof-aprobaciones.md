# Flujo del SOF y motor de aprobaciones

**Versión:** 1.0 · **Fecha:** 19 nov 2026

El SOF (solicitud de almacén) es el primer tipo de documento. El motor de aprobaciones es **genérico**: sirve igual para PR/PD y órdenes de compra en la fase 2.

## 1. Estados del documento (`requests.status`)

| Estado | Significado |
|---|---|
| `draft` | Borrador; solo lo ve y edita el solicitante |
| `in_approval` | Enviado; recorriendo los pasos de aprobación |
| `changes_requested` | Un aprobador pidió cambios; vuelve al solicitante |
| `approved` | Todos los pasos aprobados; listo para entregar |
| `delivered` | Almacén registró la entrega; stock descontado |
| `rejected` | Un aprobador rechazó; estado final |
| `cancelled` | El solicitante o un admin lo anuló; estado final |

### Transiciones permitidas

| Desde | Acción | Hacia | Quién |
|---|---|---|---|
| `draft` | `submit` | `in_approval` | Solicitante (permiso `requests.create`) |
| `draft` | `cancel` | `cancelled` | Solicitante (solo su propio borrador: los borradores ajenos no se ven) |
| `in_approval` | último paso `approve` | `approved` | Aprobador del paso |
| `in_approval` | `reject` | `rejected` | Aprobador del paso actual |
| `in_approval` | `request_changes` | `changes_requested` | Aprobador del paso actual |
| `in_approval` | `correct_line` | `in_approval` (sin cambiar) | Almacén o admin |
| `in_approval` | `cancel` | `cancelled` | Solicitante o admin (`requests.cancel_any`) |
| `changes_requested` | `resubmit` | `in_approval` | Solicitante |
| `changes_requested` | `cancel` | `cancelled` | Solicitante o admin (`requests.cancel_any`) |
| `approved` | `correct_line` | `approved` o `in_approval` (ver §4) | Almacén o admin |
| `approved` | `deliver` | `delivered` | Almacén (permiso `requests.deliver`) |
| `approved` | `cancel` | `cancelled` | Admin (`requests.cancel_any`), si no se entregó |

Anular exige un comentario (1 a 500 caracteres) que se guarda en `requests.close_comment` junto con `closed_by` y `closed_at` (E3-H5); los pasos de aprobación pendientes se cierran (puerto `ApprovalCanceller`, que implementa E4-H2). Lo que nunca se envió (sin número, incluido un borrador anulado) solo lo ve su solicitante.

Cualquier otra transición es un error de dominio (`InvalidTransitionError`). La máquina de estados vive en `src/modules/requests/domain/request-state-machine.ts` y se prueba con todas las combinaciones.

## 2. Políticas de aprobación

Una **política** define los pasos para un tipo de documento. El MVP usa **una política activa por tipo**; el diseño ya admite varias, con condiciones.

```
approval_policies
  doc_type        'SOF'
  name            'SOF estándar'
  conditions      {}          ← futuro: {"min_amount": "5000.00", "cost_center_ids": [...]}
  priority        100         ← futuro: se elige la de mayor prioridad cuyas condiciones se cumplan
  active          true

approval_policy_steps (en orden)
  1. 'Almacén'          approver_type = 'role'  approver_ref = 'warehouse'   rule = 'any'
  2. 'Gerencia local'   approver_type = 'users' approver_ref = [ruby, sergio] rule = 'any'
  (futuro) 3. 'Hong Kong'  approver_type = 'external_email'  condition {"min_amount": X}
```

| `approver_type` | Significado | MVP |
|---|---|---|
| `users` | Lista de usuarios concretos | ✓ |
| `role` | Cualquier usuario con ese rol en el cliente | ✓ |
| `requester_manager` | Jefe del solicitante | Futuro |
| `external_email` | Persona sin cuenta; aprueba por link firmado | Futuro (reservado) |

| `rule` | Significado | MVP |
|---|---|---|
| `any` | Basta con que apruebe uno de los asignados | ✓ |
| `all` | Deben aprobar todos | ✓ |

Además, cada paso puede tener `condition` (jsonb) para saltarse si no aplica (por ejemplo, Hong Kong solo desde cierto monto). En el MVP el evaluador de condiciones soporta solo `min_amount`; condiciones desconocidas hacen que el paso **sí** aplique (falla segura). `min_amount` se guarda como texto decimal y se compara con decimal.js (límite inclusivo; un total nulo cuenta como 0).

## 3. Instancia de aprobación

Al hacer `submit`:
1. Se elige la política (`doc_type` + condiciones + prioridad).
2. Se crea una `approval_instance` con una **copia** de sus pasos en `approval_steps` (así, cambiar la política después no altera documentos en curso).
3. Se resuelven los aprobadores de cada paso en `approval_step_assignees` (para `role`, se toman los usuarios con ese rol en ese momento). Solo se asigna a miembros activos con el permiso `approvals.decide` y nunca al solicitante (E4-H2).
4. El primer paso aplicable queda `pending`; los demás `waiting`; los que no aplican, `skipped`.
5. Se encola el aviso por correo a los asignados del paso `pending` (E5-H2, ADR-010): «Revisar y aprobar» con el enlace al SOF. Si el paso quedó sin asignados, se avisa a quienes tienen `approval_policies.manage`. Al cerrar, el solicitante recibe «aprobado», «rechazado» o «cambios pedidos» (con el comentario). La anulación no envía correo en el MVP.

Sin política activa, con pasos que el MVP no soporta o con todos los pasos `skipped`, el envío falla y no consume número. Reenviar tras `changes_requested` crea una **instancia nueva** (`round` + 1) con la política vigente y el total nuevo; los eventos de rondas anteriores se conservan.

Estados de un paso: `waiting` → `pending` → `approved` | `rejected` | `changes_requested`; o `skipped`; o `cancelled` (los `waiting` cuando un paso se rechaza o pide cambios, y los abiertos al anular).

**Reglas:**
- Un usuario no puede aprobar su propia solicitud en ningún paso (si es el único asignado, el paso se marca `pending` y se avisa al admin). Configurable a futuro.
- Si un usuario está asignado a dos pasos seguidos, debe aprobar cada uno (sin aprobación automática) en el MVP.
- La decisión guarda `decided_by`, `decided_at`, `comment` y genera un evento en `approval_events`. Rechazar y pedir cambios exigen comentario.
- Regla `any`: la primera aprobación cierra el paso. Regla `all`: se cierra cuando aprueban todos. Un rechazo o pedido de cambios de cualquier asignado cierra el paso, la instancia y el documento.
- Concurrencia: se bloquea primero la solicitud y luego la instancia. De dos decisiones simultáneas en un paso `any` solo cuenta la primera (la otra recibe `step_already_decided`); en `all`, la segunda recibe `stale_version` y debe recargar.
- Recordatorio (E5-H3, ADR-011): cada hora (`approvals.reminders`, cron UTC) el worker revisa los pasos `pending`. Si un paso lleva `reminder_hours` o más (de `settings` de la política de la instancia, entero 1–720; si falta, `REMINDER_HOURS`, por defecto 24), escribe un evento `reminder_sent` (`actor_type system`) y envía «Recordatorio: SOF-XXXX espera tu aprobación» a los asignados que aún no deciden y siguen activos. Como máximo uno cada 24 h por paso, contado por franja horaria. No recuerda pasos sin asignados activos, ni en tenants en solo lectura, ni si el tenant tiene el correo apagado (`notification_channels`). La línea de tiempo muestra «Recordatorio enviado · {paso}».

## 4. Corrección de una línea sin reiniciar

Es el requisito diferencial del producto. Una corrección **nunca borra** firmas: crea una nueva **revisión** de la línea y registra el cambio.

### Qué se puede corregir
`equipment_id`, `quantity`, `product_id`, `unit_price`, `notes` de una línea; agregar o quitar una línea.

### Regla de reaprobación (MVP)

| Tipo de cambio | Efecto |
|---|---|
| No cambia el monto (equipo, notas, producto equivalente con mismo precio) | Las firmas se mantienen. Se registra el evento `line_corrected` con el antes y el después. Se avisa al solicitante y a quienes ya aprobaron (solo informativo). |
| Cambia el monto, pero el total **no sube** más de `reapproval_tolerance_pct` (por defecto 0 %) | Igual que el caso anterior. |
| El total **sube** por encima de la tolerancia | Los pasos ya aprobados quedan válidos para el resto del documento, pero se crea un **paso de reconfirmación** solo para la(s) línea(s) cambiada(s), asignado a quienes aprobaron los pasos posteriores al de almacén. Si el documento estaba `approved`, vuelve a `in_approval` hasta que reconfirmen. |

- La tolerancia es configurable por política (`approval_policies.settings.reapproval_tolerance_pct`).
- La interfaz muestra la línea corregida resaltada y el aviso "Línea N corregida por X. Solo esta línea vuelve a aprobación; las demás conservan sus firmas" (pantalla 3 del prototipo).
- El PDF muestra la revisión vigente de cada línea («rev. N» desde la 2) y una nota con las correcciones de todas las rondas (quién, cuándo y motivo). Se regenera en el worker cuando el SOF queda aprobado y cuando una corrección lo deja aprobado (E5-H1, ADR-009).

### Cómo se aplica (E4-H4)
- **Quién y cuándo:** quien tiene `requests.correct_line` corrige, agrega o quita **una** línea por vez, en `in_approval` o `approved`. El motivo es obligatorio (≤ 500); el precio solo se edita al corregir.
- **Base de la tolerancia:** el total antes de esta corrección, comparado con `decimal.js`. Bajar el total o no cambiarlo nunca pide reconfirmación; el límite es inclusivo. Si la tolerancia falta en la política o no es válida, vale 0.
- **El paso de reconfirmación:** `kind = 'reconfirmation'`, regla `any`, se llama «Reconfirmación», va al final de la ronda (`pending` si no hay otro pendiente, si no `waiting`) y guarda las líneas en `line_ids`. Lo reciben quienes firmaron pasos posteriores al primero de la ronda, sin quien corrige ni el solicitante, y solo miembros activos con `approvals.decide`. Si no queda nadie, no se crea el paso, las firmas se mantienen y queda en el log y en el evento.
- **Eventos:** `line_corrected` (antes, después, totales, rama, motivo y `notifyUserIds` para el aviso de E5) y, si hay paso, `reconfirmation_requested` y `step_pending`.
- **Marca de la línea:** `needs_reconfirmation` se pone solo cuando se crea el paso y se limpia cuando la ronda termina (aprobada, rechazada, cambios pedidos o anulada) y al reenviar.
- **Bloqueo:** el mismo orden que al decidir (solicitud → instancia), con `version` de la solicitud y `revision` esperada de la línea.
- **Agregar y quitar:** una línea agregada empieza en revisión 1. Una quitada queda `removed` y deja su número sin reusar. No se puede quitar la última línea activa.
- **Edición en «Cambios solicitados»:** el solicitante edita en sitio (empareja por producto, actualiza, inserta o marca `removed`); las líneas ya no se borran si la solicitud tiene número.
- **Límites del MVP:** los pasos `skipped` por monto mínimo no se reactivan aunque el total nuevo los haga aplicar; dos reconfirmaciones seguidas son dos pasos en secuencia; la tolerancia se lee de la política vigente, no de la copia de la instancia.

### Modelo
`request_lines` guarda la revisión vigente (`revision`, `status`). El historial completo va en `request_line_revisions` (copia de la línea antes del cambio + `changed_by`, `changed_at`, `reason`).

## 5. Entrega y stock

- `deliver` solo desde `approved`. Por cada línea activa crea un `stock_movement` tipo `delivery_out` y descuenta `stock_levels` en el almacén del documento, en **una sola transacción**.
- Si el stock no alcanza: el MVP **permite** la entrega dejando el stock negativo y marca una advertencia en el evento (Genrent aún no tiene inventario confiable). Configurable a futuro: `tenant_settings.inventory.allow_negative`.
- Cómo se escribe (E6-H1, ADR-012): `inventory.recordMovement` recibe **todas las líneas en un lote**, en la transacción de la entrega (orden de bloqueo: solicitud → saldos ordenados por `productId`). Cada movimiento lleva la llave `deliver:<requestLineId>`, así que reintentar no descuenta dos veces. La política de negativos llega por `deps` (`allow` en el MVP) y el resultado marca los productos que quedaron en negativo.
- Cómo se registra (E6-H3): `deliverRequest` bloquea la solicitud, valida estado y `version`, llama a `recordMovement`, pasa a `delivered` con `delivered_at`, escribe el evento `delivered` por el motor de aprobaciones (con `negativeProductIds` y `negativeBalances`), pide el PDF de la nueva versión y audita `request.delivered`. No envía correo. Antes de confirmar, el diálogo muestra qué productos quedarían negativos (vista previa informativa: un producto sin saldo cuenta desde 0).
- Sin reversión de entregas en el MVP.
- Entregas parciales: fuera del MVP (el estado `partially_delivered` queda reservado).

## 6. Línea de tiempo (`approval_events`)

Cada acción crea un evento inmutable: `created`, `submitted`, `step_pending`, `step_approved`, `step_rejected`, `changes_requested`, `resubmitted`, `line_corrected`, `reconfirmation_requested`, `approved`, `delivered`, `cancelled`, `reminder_sent`. La pantalla 3 dibuja la línea de tiempo a partir de estos eventos y de los pasos.

Cómo se arma (E4-H3):
- **Orden:** primero «Solicitud creada»; luego los eventos de todas las rondas, ordenados por `created_at`; al final, el paso `pending` de la ronda vigente con los asignados que faltan («Ruby o Sergio» si basta uno, «Ruby y Sergio» si deben aprobar todos) y los pasos `waiting`, en gris. La entrega va como próxima mientras no esté entregada.
- **Qué no se dibuja:** `step_pending`, los pasos `skipped` y los tipos que la pantalla aún no conoce.
- **Regla `all`:** una firma que no cierra el paso se muestra como «Aprobación parcial · {paso}»; cuando firma el último, sale «Aprobado por {paso}».
- **Entrega (E6-H3):** el evento `delivered` se dibuja como «Entrega en almacén · autor · fecha» y, si hubo negativos, «N productos quedaron con stock negativo». Sin evento (datos antiguos) se deriva de `delivered_at`.
- **Rondas anteriores:** un pedido de cambios queda detenido, seguido de «Reenviada a aprobación». Mientras el SOF está en «Cambios solicitados», la aprobación figura como próxima.
- **Sin instancia** (borradores, anulados antes de enviar): la línea se deriva de las fechas de la solicitud.

## 7. Numeración

- Al pasar de `draft` a `in_approval` se asigna el número (`SOF-0143`) desde `document_sequences` con bloqueo de fila (`SELECT ... FOR UPDATE`), para no repetir números con usuarios simultáneos.
- Los borradores no consumen número; se muestran como "Borrador".
- Prefijo y siguiente número se configuran por cliente (para continuar el correlativo de Genrent).

## 8. Casos borde a probar

1. Dos aprobadores con regla `any` aprueban al mismo tiempo → solo cuenta la primera decisión; la segunda recibe "ya fue decidido".
2. Un aprobador es desactivado con pasos pendientes → el paso queda visible para el admin, que puede reasignar.
3. Corrección mientras alguien está aprobando → se usa `requests.version` (bloqueo optimista); la acción que llega tarde recibe un error y la pantalla se recarga.
4. Se cambia la política con documentos en curso → los documentos en curso siguen con su copia.
5. Cliente suspendido → todo en solo lectura, sin errores 500.
6. Usuario de otro tenant intenta abrir `/solicitudes/<id>` → 404 (no 403, para no revelar existencia).
