# Mapa técnico de los flujos del MVP

**Para el equipo.** Este documento es un índice con diagramas: muestra cómo encajan las piezas y dónde está cada cosa. No repite las reglas de negocio ni las decisiones de diseño; esas viven en [flujo-sof-aprobaciones.md](flujo-sof-aprobaciones.md) (estados, motor, corrección, entrega, línea de tiempo, numeración), [modelo-datos.md](modelo-datos.md) y los ADR enlazados al final. La versión sin jerga está en [flujos-mvp.md](../producto/flujos-mvp.md).

La fuente de verdad de las transiciones es el código: `src/modules/requests/domain/request-state-machine.ts` (funciones puras, sin permisos). Quién puede disparar cada evento lo deciden `request-actions.ts` y los casos de uso.

## 1. Estados del SOF

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> in_approval: submit
    draft --> cancelled: cancel
    in_approval --> approved: approve (último paso)
    in_approval --> rejected: reject
    in_approval --> changes_requested: request_changes
    in_approval --> in_approval: correct_line
    in_approval --> cancelled: cancel
    changes_requested --> in_approval: resubmit
    changes_requested --> cancelled: cancel
    approved --> approved: correct_line (dentro de tolerancia)
    approved --> in_approval: correct_line (reconfirm)
    approved --> delivered: deliver
    approved --> cancelled: cancel
    delivered --> [*]
    rejected --> [*]
    cancelled --> [*]
```

- `approve` en la máquina es solo la aprobación del **último** paso; los pasos intermedios los resuelve el motor sin cambiar el estado del documento (`statusAfterDecision`, `domain/decision.ts`).
- `correct_line` desde `approved` va a `in_approval` solo si se creó un paso de reconfirmación (`options.reconfirm`), no por el mero hecho de superar la tolerancia: sin destinatarios, no hay paso y el estado no cambia.
- `delivered`, `rejected` y `cancelled` son terminales (`TERMINAL_STATUSES`). Cualquier otro evento lanza `InvalidTransitionError` (409).
- Reservado y no implementado: `partially_delivered`.

## 2. Acción → permiso → estados

`availableActions()` (`requests/domain/request-actions.ts`) calcula qué botones ve cada persona; los casos de uso vuelven a revisar con `requirePermission`. El mapa rol → permisos es `ROLE_PERMISSIONS` en `identity/domain/permissions.ts`; los permisos válidos están en `src/shared/permissions.ts`.

| Acción | Caso de uso | Permiso y condiciones | Estados |
|---|---|---|---|
| Crear y editar borrador | `create-draft`, `update-draft` | `requests.create`; solo el dueño | `draft`, `changes_requested` (editar) |
| Enviar / reenviar | `submit-request` | `requests.create`; solo el dueño | `draft` (submit), `changes_requested` (resubmit) |
| Aprobar, pedir cambios, rechazar | `decide-request` | `approvals.decide`; el paso pendiente debe ser del usuario; nunca el dueño (`own_request`) | `in_approval` |
| Corregir una línea | `correct-line` | `requests.correct_line` | `in_approval`, `approved` |
| Registrar entrega | `deliver-request` | `requests.deliver` | `approved` |
| Anular | `cancel-request` | Dueño con `requests.create`, o cualquiera con `requests.cancel_any` (nunca un borrador ajeno) | Dueño: `draft`, `in_approval`, `changes_requested`. `cancel_any`: `in_approval`, `changes_requested`, `approved` |
| Descargar PDF | `documents.getSofPdf` | Visibilidad del SOF | Todos (con marca de agua si no está aprobado) |
| Ver el SOF | `get-request-detail`, `list-requests` | `requests.read_own` (solo los propios) o `requests.read_all` (todo salvo borradores ajenos) | Todos |

Reglas transversales: con `ctx.readOnly` (tenant suspendido o cancelado, ADR-006) las acciones de escritura se rechazan; un SOF de otro tenant devuelve 404, no 403 (ADR-005). `purchasing` existe como rol pero no tiene permisos en el MVP.

Quién tiene qué (resumen de `ROLE_PERMISSIONS`):

| Rol | Permisos |
|---|---|
| `admin` | Todos |
| `requester` | `requests.create`, `requests.read_own` |
| `warehouse` | `requests.create`, `requests.read_own`, `requests.read_all`, `requests.correct_line`, `requests.deliver`, `approvals.decide`, `catalog.manage`, `inventory.manage` |
| `approver` | `requests.read_own`, `requests.read_all`, `approvals.decide` |

## 3. Enviar y aprobar: de la acción al correo

`requests` orquesta; `approvals` es el motor y se alcanza solo por puertos (ADR-008). Todo lo de la parte superior ocurre en **una transacción** `withTenant`; lo de abajo sale después del commit (`afterCommit`).

```mermaid
sequenceDiagram
    autonumber
    actor U as Usuario
    participant A as Server action
    participant R as requests
    participant M as approvals (motor)
    participant DB as Postgres
    participant Q as pg-boss
    participant W as Worker
    participant X as Resend y almacenamiento de archivos

    U->>A: Enviar o decidir
    A->>A: Valida contrato Zod, arma ctx
    A->>R: caso de uso con ctx y deps (una transacción)
    R->>DB: Bloquea la solicitud (FOR UPDATE) y revisa permiso y versión
    R->>DB: Solo al enviar: toma el número de la secuencia
    R->>M: approvals.start o decider.decide
    M->>DB: Bloquea la instancia, aplica any o all
    M->>DB: Inserta eventos inmutables en approval_events
    M-->>R: outcome y eventIds
    R->>DB: Actualiza estado y versión, escribe audit_events
    R-->>A: Commit
    R->>Q: afterCommit encola notifications.send-email con ids
    alt El resultado es approved
        R->>Q: afterCommit encola documents.render-pdf
    end
    A-->>U: ActionResult
    Q->>W: Entrega los jobs
    W->>DB: Arma ctx del job y relee eventos, SOF y contactos
    W->>X: Envía el correo con Resend
    W->>X: Genera el PDF, lo guarda y agrega fila en files
```

Puntos a recordar (detalle en los ADR):

- **Orden de bloqueos:** solicitud → instancia → política (`FOR SHARE`); en entrega: solicitud → saldos por `productId` → instancia (ADR-008, ADR-012).
- **Concurrencia:** `version` de la solicitud (409 `stale_version`) y regla `any` (`step_already_decided`); ver flujo §3 y §8.
- **Resultados de una decisión (`outcome`):** `partial` (firma parcial en regla `all`; no genera correo), `advanced` (pasa al paso siguiente), `approved`, `rejected`, `changes_requested`. Solo `approved` programa el PDF.
- **Los avisos no bloquean la acción:** si encolar falla, se registra un `warn` y el usuario sigue (ADR-010). Los recordatorios cubren el caso de un aviso perdido.
- **Payload de los jobs:** solo ids (`tenantId`, `userId`, `requestId`, `eventIds`); el worker resuelve textos, destinatarios, marca y enlaces al enviar (ADR-010).
- **Quién recibe qué** lo decide `planNotifications` (`notifications/domain/plan-notifications.ts`): aviso de paso pendiente («espera tu aprobación», «necesita tu reconfirmación»), decisión al solicitante («fue aprobada», «fue rechazada», «necesita cambios»), corrección de línea, y «no tiene aprobadores asignados» para quien tiene `approval_policies.manage`. Anular y entregar no envían correo.

## 4. Corrección de línea con tolerancia

Reglas y casos en [flujo §4](flujo-sof-aprobaciones.md). El camino del código en `requests/application/correct-line.ts`:

```mermaid
flowchart TD
    A["correctLine: permiso requests.correct_line"] --> B["Bloquea la solicitud y revisa version y estado"]
    B --> C["Lee la tolerancia de la política vía ApprovalCorrector"]
    C --> D["Aplica el cambio y calcula el total nuevo con decimal.js"]
    D --> E{"reapprovalBranch"}
    E -->|"amount_unchanged"| F["Firmas se mantienen"]
    E -->|"within_tolerance"| F
    E -->|"above_tolerance"| G["El motor crea el paso Reconfirmación si hay destinatarios"]
    F --> H["Guarda revisión anterior en request_line_revisions y la línea con revision + 1"]
    G --> H
    H --> I["Evento line_corrected y quizá reconfirmation_requested"]
    I --> J["Estado: nextStatus con reconfirm"]
    J --> K["Sube version, audita, afterCommit: notify y PDF si sigue approved"]
```

La regla de la rama es `domain/reapproval.ts` (base: total anterior; límite inclusivo; bajar nunca reconfirma). `needsReconfirmation` se limpia al cerrar la ronda (aprobada, rechazada, cambios pedidos, anulada) y al reenviar.

## 5. Entrega y `stock_movements`

Reglas en [flujo §5](flujo-sof-aprobaciones.md) y [ADR-012](../arquitectura/adr-012-inventario-libro-movimientos.md).

```mermaid
flowchart TD
    A["deliverRequest: permiso requests.deliver"] --> B["Bloquea la solicitud, valida approved y version"]
    B --> C["deliveryItems: solo líneas activas"]
    C --> D["inventory.recordMovement: un lote en la misma transacción"]
    D --> E["Por línea: inserta delivery_out con llave deliver:requestLineId"]
    E --> F["Upsert atómico en stock_levels, permite saldo negativo"]
    F --> G["Estado delivered con delivered_at"]
    G --> H["Evento delivered en approval_events, con productos negativos"]
    H --> I["Audita request.delivered y encola documents.render-pdf"]
```

- La vista previa (`get-delivery-preview`) proyecta saldos con `projectDelivery` y no escribe nada.
- La llave `deliver:<requestLineId>` hace idempotente el reintento (`stock.replayed`).
- `stock_movements` solo recibe insert; `stock_levels` solo actualiza `quantity` y `updated_at` (ADR-012). Sin reversión ni ajustes en el MVP.

## 6. Procesos del worker

`pnpm worker` (`src/worker.ts` → `src/worker-runtime.ts`) arranca pg-boss con la conexión de administración, crea las colas de `QUEUES` y registra un consumidor por cola. Los reintentos están en `QUEUE_POLICIES` (`src/shared/ports/job-queue.ts`).

| Cola | Quién la encola | Qué hace | Reintentos | Referencia |
|---|---|---|---|---|
| `documents.render-pdf` | `decideRequest` (al aprobar), `correctLine` (si sigue aprobado), `deliverRequest` | Renderiza el PDF de una versión (`singletonKey pdf:{id}:{version}`) y agrega una fila a `files` | 3, con backoff desde 30 s | ADR-009 |
| `notifications.send-email` | `submitRequest`, `decideRequest`, `correctLine` y el cron de recordatorios | Resuelve destinatarios y envía por Resend (`singletonKey notify:{eventIds[0]}`) | 5, con backoff desde 60 s | ADR-010 |
| `approvals.reminders` | Cron horario `0 * * * *` (UTC), sin tenant | Recorre los tenants con `withSystemTenant`, escribe `reminder_sent` y encola los correos | 0: la hora siguiente lo reevalúa | ADR-011, flujo §3 |
| `catalog.import` | Confirmar importación de productos o equipos | Procesa el Excel o CSV validado | Política por defecto | E2-H3 |
| `inventory.import-stock` | Confirmar importación de stock inicial | Procesa el stock inicial | Política por defecto | ADR-012, E6-H2 |

El worker no importa de `src/app`: la composición compartida está en `src/composition/` (ADR-008, ADR-009). El reporte de errores del worker va por Sentry (ADR-014).

## 7. Dónde vive cada cosa

| Tema | Módulo | Carpeta clave | Documento |
|---|---|---|---|
| Estados, acciones, anulación, reaprobación, entrega, numeración | `requests` | `src/modules/requests/domain`, `application` | [flujo-sof-aprobaciones.md](flujo-sof-aprobaciones.md) §1, §4, §5, §7 |
| Políticas, instancias, pasos, decisiones, línea de tiempo, recordatorios | `approvals` | `src/modules/approvals/domain`, `infrastructure` | flujo §2, §3, §6 |
| Usuarios, invitaciones, roles, permisos, tenants, planes, auditoría, consola SuperAdmin | `identity` | `src/modules/identity` | [ADR-002](../arquitectura/adr-002-identidad-roles-planes.md), [ADR-007](../arquitectura/adr-007-contexto-plataforma.md) |
| Productos, equipos, centros de costo, importación | `catalog` | `src/modules/catalog` | [modelo-datos.md](modelo-datos.md) |
| Libro de movimientos y saldos, stock inicial | `inventory` | `src/modules/inventory` | [ADR-012](../arquitectura/adr-012-inventario-libro-movimientos.md) |
| PDF del SOF y tabla `files` | `documents` | `src/modules/documents`, plantilla en `src/ui/pdf` | [ADR-009](../arquitectura/adr-009-documentos-pdf.md), [ADR-013](../arquitectura/adr-013-almacenamiento-gcs.md) |
| Qué correo sale y a quién | `notifications` | `src/modules/notifications`, plantillas en `src/ui/emails` | [ADR-010](../arquitectura/adr-010-avisos-correo.md) |
| Contexto, errores, `action()` y `route()` | transversal | `src/shared`, `src/app/_lib` | [ADR-004](../arquitectura/adr-004-contexto-base-de-datos.md), [ADR-005](../arquitectura/adr-005-entrega-ctx-errores.md) |
| Composición web y worker | transversal | `src/composition`, `src/worker-runtime.ts` | [ADR-008](../arquitectura/adr-008-requests-orquesta-approvals.md), [ADR-011](../arquitectura/adr-011-jobs-sistema.md) |
| Textos de la interfaz | transversal | `src/ui/messages/es-PE.ts` | [design-tokens.md](../ui/design-tokens.md) |
| Pantallas y rutas | transversal | `src/app` | [mapa-pantallas.md](../ui/mapa-pantallas.md) |

## 8. Referencias

- [ADR-001](../arquitectura/adr-001-monolito-modular.md) Monolito modular y reglas de capas.
- [ADR-002](../arquitectura/adr-002-identidad-roles-planes.md) Login, roles, planes y SuperAdmin.
- [ADR-003](../arquitectura/adr-003-stack.md) Stack.
- [ADR-004](../arquitectura/adr-004-contexto-base-de-datos.md) Contexto de base de datos y RLS.
- [ADR-005](../arquitectura/adr-005-entrega-ctx-errores.md) `Ctx`, errores y `action()`/`route()`.
- [ADR-006](../arquitectura/adr-006-sesion-empresa-activa.md) Sesión, empresa activa y solo lectura.
- [ADR-007](../arquitectura/adr-007-contexto-plataforma.md) Contexto de plataforma.
- [ADR-008](../arquitectura/adr-008-requests-orquesta-approvals.md) `requests` orquesta, `approvals` es el motor.
- [ADR-009](../arquitectura/adr-009-documentos-pdf.md) PDF del SOF.
- [ADR-010](../arquitectura/adr-010-avisos-correo.md) Avisos por correo.
- [ADR-011](../arquitectura/adr-011-jobs-sistema.md) Jobs de sistema por tenant.
- [ADR-012](../arquitectura/adr-012-inventario-libro-movimientos.md) Inventario: libro de movimientos.
- [ADR-013](../arquitectura/adr-013-almacenamiento-gcs.md) Archivos en Google Cloud Storage.
- [ADR-014](../arquitectura/adr-014-reporte-errores.md) Reporte de errores con Sentry.
