# E6 · Inventario y entrega

Puede ir en paralelo con E5.

### E6-H1 · Stock y movimientos
**Criterios de aceptación**
- [x] Tablas `stock_levels`, `stock_movements` con RLS; los movimientos son solo insert.
- [x] Caso de uso `recordMovement` que inserta el movimiento y actualiza el saldo en la misma transacción (prueba de concurrencia).
- [x] `searchProducts` (E2) muestra el stock del almacén por defecto.

Estado: en revisión · Issue: [#28](https://github.com/Johguxo/modern-erp/issues/28)

### E6-H2 · Stock inicial desde Excel
**Criterios de aceptación**
- [x] `/configuracion/stock`: plantilla, subida, vista previa y confirmación (mismo patrón que E2-H3).
- [x] Crea movimientos `initial`; si el producto no existe, la fila se marca con error.
- [x] Tabla de stock actual con búsqueda (E6-H2a).

> Nota (E6-H1): `initial` **suma** como cualquier movimiento; marcar con error las filas de productos que ya tienen movimientos (para no duplicar el stock). Llamar a `inventory.recordMovement` por lotes con la llave `import:<jobId>:<fila>` (idempotente ante reintentos del job; el worker reconstruye el `ctx` del creador con `resolveJobCtx`). El buscador ya muestra «Stock: —» hasta que se cargue el stock inicial.

> Hecho (E6-H2): se rechazan los productos que ya tienen cualquier movimiento en el almacén por defecto (`already_has_stock`), los códigos repetidos (todas sus filas) y la coma decimal. Sin columnas de almacén ni de nota. **No hay forma de corregir un stock inicial equivocado en el MVP** (no hay ajustes); la plantilla y el diálogo lo advierten. Pendiente de confirmar con el PO.

Estado: en revisión · Issue: [#29](https://github.com/Johguxo/modern-erp/issues/29)

### E6-H3 · Registrar entrega
**Como** almacén **quiero** registrar la entrega de un SOF aprobado **para** que el stock se descuente solo.

**Criterios de aceptación**
- [x] Botón "Registrar entrega" en la pantalla 3 (permiso `requests.deliver`, estado `approved`).
- [x] En una transacción: movimientos `delivery_out` por línea activa, saldos actualizados, estado `delivered`, evento `delivered`.
- [x] Si algún saldo queda negativo, se permite (configuración por defecto) y el evento guarda la advertencia; la interfaz la muestra antes de confirmar.
- [x] E2E del flujo completo: crear → aprobar → entregar → ver el stock reducido.

> Nota (E3-H4): el detalle ya muestra «Registrar entrega» (acción `deliver`, deshabilitada) a quien tiene `requests.deliver` en `approved`. Aquí: conectarla en `IMPLEMENTED_ACTIONS`.

> Nota (E6-H1): la entrega llama a `inventory.recordMovement` una sola vez con todas las líneas (tipo `delivery_out`, llave `deliver:<requestLineId>`, `warehouseId` del documento) dentro de la transacción de `deliver`, por un puerto `StockRecorder` de `requests` implementado en `src/composition/requests.ts` (ADR-012). Guardar `negativeProductIds` como advertencia en el evento y pedir el PDF con `PdfScheduler` (ADR-009).

> Hecho (E6-H3): en dos PRs (backend y pantalla). El evento `delivered` lo escribe el motor de aprobaciones por el puerto `ApprovalDeliveryLog` (acepta SOF sin instancia). La vista previa de negativos es informativa y se calcula al cargar el detalle; un producto sin saldo cuenta desde 0. La entrega no envía correo y **no se puede revertir en el MVP** (pendiente de confirmar con el PO). Limitación conocida: un SOF aprobado sin instancia de aprobación (solo datos sembrados) deriva su línea de tiempo y no muestra el evento `delivered` ni su advertencia, aunque el evento sí se guarda.

Estado: en revisión · Issue: [#30](https://github.com/Johguxo/modern-erp/issues/30)
