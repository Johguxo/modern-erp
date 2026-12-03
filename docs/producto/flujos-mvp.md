# Cómo funciona LinkUs: los flujos del MVP

Este documento explica, sin tecnicismos, qué hace la plataforma LinkUs en su primera versión (MVP) y cómo recorre una solicitud de almacén desde que se pide hasta que se entrega. Para el detalle de cada pantalla por rol, mira las [guías de uso](../guias/README.md). El alcance formal está en el [PRD del MVP](prd-mvp.md).

## Qué problema resuelve

Hoy muchas empresas medianas piden material de almacén con un Excel previo que alguien pasa a mano al documento oficial, juntan las firmas una por una, concilian todos los días y, si una línea tiene un error (por ejemplo, un repuesto asignado al equipo equivocado), tienen que **reiniciar todas las firmas**. Además no hay un catálogo con códigos ni se sabe en qué estado está cada pedido.

LinkUs reemplaza ese circuito con una sola plataforma web:

- La solicitud de almacén (SOF) se crea con productos del catálogo y el total se calcula solo.
- La cadena de aprobación es configurable y cada decisión queda en una línea de tiempo.
- Una línea se puede **corregir sin reiniciar las firmas** ya dadas (salvo que el monto suba por encima de lo permitido).
- Se genera un PDF con número correlativo y firmas, y cada aprobador recibe un aviso por correo.
- El stock baja cuando almacén registra la entrega.

El primer cliente es Genrent. En esta versión solo existe un tipo de documento: el SOF.

## Quién hace qué

Cada persona tiene uno o más roles en su empresa. Una misma persona puede tener varios.

| Rol | Qué hace en el flujo |
|---|---|
| **Solicitante** | Crea solicitudes, las envía a aprobación, corrige lo que le piden cambiar, las reenvía o las anula (mientras no estén aprobadas). Solo ve las suyas. |
| **Almacén** | Aprueba el paso que le toque, corrige líneas de solicitudes en aprobación o ya aprobadas, registra la entrega y revisa el stock. También gestiona el catálogo y el stock inicial. Ve todas las solicitudes enviadas. |
| **Aprobador** | Aprueba, pide cambios o rechaza en el paso que le corresponde. Ve todas las solicitudes enviadas. |
| **Administrador** | Gestiona usuarios, catálogo, stock inicial, la ruta de aprobación y los datos de la empresa. Puede anular cualquier solicitud enviada, incluso una ya aprobada, y hacer todo lo que hacen los demás roles. |

Una regla general: **nadie aprueba su propia solicitud**, tenga el rol que tenga. Además, el equipo de LinkUs da de alta a cada empresa cliente, define su plan y crea a su primer administrador.

## El recorrido de una solicitud

```mermaid
flowchart TD
    A["Solicitante crea el borrador"] --> B["Envía a aprobación<br/>recibe su número SOF"]
    B --> C["Paso 1 de aprobación<br/>por ejemplo Almacén"]
    C -->|"Aprueba"| D["Siguientes pasos<br/>por ejemplo Gerencia local"]
    D -->|"Aprueba el último paso"| E["Aprobada<br/>se genera el PDF con firmas"]
    C -->|"Pide cambios"| F["Cambios solicitados"]
    D -->|"Pide cambios"| F
    F -->|"El solicitante corrige y reenvía"| C
    C -->|"Rechaza"| G["Rechazada<br/>cierre definitivo"]
    D -->|"Rechaza"| G
    E --> H["Almacén registra la entrega<br/>el stock se descuenta"]
    H --> I["Entregada"]
    A -->|"Anular"| X["Anulada"]
    C -->|"Anular"| X
    F -->|"Anular"| X
    E -->|"Anula el administrador"| X
    C -.->|"Almacén corrige una línea"| C
    E -.->|"Almacén corrige una línea"| E
```

Las líneas punteadas son las correcciones de línea: no mueven la solicitud de lugar salvo que el monto suba más de lo permitido (ver más abajo).

### Estados que verá el usuario

«Borrador», «En aprobación», «Cambios solicitados», «Aprobada», «Entregada», «Rechazada» y «Anulada». «Entregada», «Rechazada» y «Anulada» son finales: no se pueden reabrir.

### Paso a paso

1. **Crear.** El solicitante entra a «Nueva solicitud», elige el «Centro de costo», escribe el «Motivo», busca productos en «Agregar desde el catálogo» e indica la cantidad (y el «Equipo» si corresponde). El «Total estimado (precio referencial automático)» se calcula solo. Puede «Guardar borrador» para seguir después; un borrador solo lo ve su dueño y todavía no tiene número.
2. **Enviar.** Con «Enviar a aprobación» la solicitud recibe su número correlativo (por ejemplo, SOF-0143) y entra en la ruta de aprobación. La ruta no la elige el solicitante: la define el administrador. Para enviar hacen falta centro de costo, motivo y al menos un ítem.
3. **Aprobaciones por pasos.** La ruta es una lista ordenada de pasos. Cada paso apunta a un rol (por ejemplo, todo el que tenga el rol de almacén) o a personas concretas, y exige que apruebe **uno cualquiera** de ellos o **todos**. El primer paso queda pendiente y sus aprobadores reciben un correo; al aprobarse, pasa al siguiente. La ruta estándar tiene dos pasos: «Almacén» y «Gerencia local».
4. **Decidir.** En su paso, el aprobador elige:
   - «Aprobar» (comentario opcional).
   - «Pedir cambios» (comentario obligatorio): la solicitud vuelve al solicitante, que usa «Editar solicitud» y «Reenviar a aprobación». Al reenviar empieza una nueva ronda de aprobación con la ruta vigente.
   - «Rechazar» (comentario obligatorio): cierra la solicitud para siempre.

   Cuando aprueba el último paso, la solicitud queda «Aprobada».
5. **PDF con firmas.** Al quedar aprobada, la plataforma genera en segundo plano el PDF del documento con su número, las líneas, el total y las firmas de cada paso. Se descarga con «Descargar PDF» en cualquier momento; mientras la solicitud no esté aprobada sale con una marca de agua («BORRADOR», «RECHAZADO» o «ANULADO», según el caso).
6. **Entrega y stock.** Almacén abre la solicitud aprobada y pulsa «Registrar entrega». La entrega es de **toda** la solicitud y descuenta del stock cada línea; no se puede deshacer. Si algún producto quedara con stock negativo, el sistema lo avisa antes de confirmar y la entrega se registra igual, porque el cliente piloto aún no tiene un inventario confiable. No hay entregas parciales ni se puede revertir una entrega.

### Corregir una línea sin reiniciar las firmas

Es el diferencial del producto. Mientras la solicitud está «En aprobación» o ya «Aprobada», almacén pulsa «Corregir una línea» y elige corregir, agregar o quitar una línea, siempre con un motivo obligatorio. Se cambia **una línea por vez**.

- Si el monto total **no cambia** (por ejemplo, se corrige el equipo), o cambia pero **no sube** más de la tolerancia, **todas las firmas se mantienen**. El solicitante y quienes ya aprobaron reciben un aviso informativo. La tolerancia estándar es 0 %: bajar el total nunca pide nada; subirlo, sí.
- Si el total **sube por encima de la tolerancia**, se agrega un paso de «Reconfirmación» solo para esa línea, que reciben quienes firmaron después del primer paso. Las demás líneas conservan sus firmas. Si la solicitud ya estaba «Aprobada», vuelve a «En aprobación» hasta que reconfirmen, y mientras tanto no se puede registrar la entrega.
- La línea de tiempo muestra quién corrigió qué, cuándo y por qué, y el PDF se regenera con la revisión vigente y una nota con las correcciones.

### Aprobar desde el celular, por correo

El aprobador recibe un correo con el asunto «SOF-XXXX espera tu aprobación» (con el número real) y un botón «Revisar y aprobar». El botón abre la solicitud en el navegador del celular (si hace falta, pide iniciar sesión) y desde ahí decide con un toque. No hay una aplicación aparte: las pantallas de bandeja, nueva solicitud y detalle están pensadas para funcionar bien en el teléfono.

### Recordatorios y otros avisos

- **Recordatorio:** si un paso lleva 24 horas o más sin decidirse, quienes aún no han decidido reciben «Recordatorio: SOF-XXXX espera tu aprobación». Como máximo uno cada 24 horas por paso. El plazo no se cambia desde la pantalla en esta versión.
- **Al solicitante:** correo cuando su solicitud es aprobada, rechazada o necesita cambios (con el comentario del aprobador), y cuando alguien corrige una línea.
- **Sin aprobadores:** si un paso queda sin nadie que pueda aprobarlo, el administrador recibe el aviso «SOF-XXXX no tiene aprobadores asignados». La solicitud queda detenida: se anula y se vuelve a crear.
- Anular y registrar la entrega no envían correo.

## Qué configura el administrador

| Tema | Qué se hace |
|---|---|
| **Usuarios e invitaciones** | En «Usuarios», «Invitar usuario» con el correo y los roles. La persona recibe un correo y crea su cuenta (la invitación vence en 7 días; se puede «Reenviar» o «Anular»). Se pueden cambiar roles, «Desactivar» y «Reactivar». Siempre debe quedar un administrador activo y el plan de la empresa fija un máximo de usuarios. |
| **Catálogo** | «Productos», «Equipos» y «Centros de costo»: crear, editar, activar o desactivar. Productos y equipos se pueden cargar masivamente con «Importar desde Excel»: se descarga una plantilla, se sube, se revisa la vista previa y con «Confirmar importación» entran solo las filas válidas. |
| **Stock inicial** | En «Stock», «Importar stock inicial» desde Excel, una sola vez por producto (no se corrige después). El stock se ve por producto; «—» significa que no tiene saldo registrado. |
| **Política de aprobación** | En «Aprobaciones» se definen los pasos en orden, quién aprueba en cada uno (un rol o personas concretas) y si basta uno o deben aprobar todos. Los cambios valen para solicitudes nuevas y reenviadas; las que están en curso conservan la ruta con la que se enviaron. |
| **Marca y numeración** | En «Empresa»: nombre visible, color, logo, moneda y la numeración de los SOF (prefijo y siguiente número, para continuar un correlativo que ya se usaba). |

El administrador puede además anular cualquier solicitud enviada. Detalle en la [guía del administrador](../guias/administrador.md).

## Aislamiento entre empresas

LinkUs atiende a varias empresas en la misma plataforma, pero **cada empresa solo ve sus propios datos**: usuarios, catálogo, stock, solicitudes y PDFs. Una persona de otra empresa que intente abrir una solicitud ajena recibe una página de «no encontrado», como si no existiera. Si una misma persona trabaja en varias empresas, elige en cuál entrar. Si la suscripción de una empresa se suspende o se cancela, sigue pudiendo consultar su información, pero en modo solo lectura: no puede crear ni modificar nada.

## Fuera del MVP (lo que viene)

Según el PRD, esto no está en la primera versión, aunque el diseño ya deja el espacio preparado:

- Inicio de sesión con Microsoft (hoy es correo y contraseña).
- Cadenas de aprobación distintas por monto, área o tipo de documento (hoy hay una sola ruta para el SOF).
- Aprobación de personas externas, como el equipo de Hong Kong, por un enlace en el correo.
- Otros documentos: solicitudes de compra, cotizaciones comparadas con IA y órdenes de compra.
- Avisos por WhatsApp y Teams.
- Guardar los PDF en SharePoint.
- Varios almacenes (hoy hay uno por defecto), entregas parciales, reversión de entregas y ajustes manuales de stock.
- Roles personalizados (hoy son cuatro roles fijos).
- Tablero e indicadores y cierre diario.
- Cobro automático de suscripciones.

## Dónde seguir leyendo

- [Guía del solicitante](../guias/solicitante.md)
- [Guía de almacén](../guias/almacen.md)
- [Guía del aprobador](../guias/aprobador.md)
- [Guía del administrador](../guias/administrador.md)
- Para el equipo técnico: [mapa técnico de los flujos](../dominio/flujos-mvp-tecnico.md).
