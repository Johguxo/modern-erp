# ADR-012 – Inventario: libro de movimientos y saldo

**Fecha:** 30 nov 2026 · **Estado:** aceptada

## Contexto
E6 agrega el stock. Hay tres formas de cambiarlo: el stock inicial desde Excel (E6-H2), la entrega de un SOF aprobado (E6-H3) y, más adelante, los ajustes y las recepciones. El saldo tiene que cuadrar siempre con su historial y aguantar entregas simultáneas del mismo producto. Además, el buscador de catálogo (E2) debe mostrar el stock sin que `catalog` dependa de `inventory`.

## Decisión
1. **Libro y saldo.** `stock_movements` es un libro de solo insert: `app_user` no puede hacer UPDATE ni DELETE. `stock_levels` guarda el saldo por (`tenant_id`, `warehouse_id`, `product_id`). `app_user` solo puede actualizar `quantity` y `updated_at`, que es lo que necesita el upsert. Las cantidades son `numeric(14,3)` en la base, `decimal.js` en el dominio y texto en los contratos.
2. **Un solo camino de escritura: `inventory.recordMovement`.**
   - Recibe un lote de movimientos y corre en la transacción de quien lo llama, por ejemplo la de `deliver` en E6-H3. No abre una propia.
   - Por cada ítem inserta el movimiento y aplica el delta con un upsert atómico: `insert … on conflict do update set quantity = quantity + excluded.quantity returning`. Ese upsert bloquea la fila y relee el valor confirmado, así que no se pierden actualizaciones.
3. **Orden fijo de locks.** Dentro del lote, los ítems se ordenan por `productId` (comparación binaria), luego por la llave y luego por su posición. Quien llama tiene que pasar **todo el lote en una sola llamada**: si E6-H3 llamara una vez por línea, perdería el orden y podría provocar deadlocks.
4. **Idempotencia.** Cada movimiento puede llevar una `idempotency_key`, única por tenant (índice único parcial). Ejemplos: `deliver:<requestLineId>` o `import:<jobId>:<fila>`. Si la llave se repite con los mismos datos, devuelve lo ya registrado (`replayed`) y no toca el saldo. Si se repite con otros datos, `ConflictError movement_key_reused`.
5. **Saldo negativo.** La regla `NegativeStockPolicy` llega por `deps`, y en el MVP es `allow` (flujo §5). El caso de uso marca `negativeProductIds` para que la entrega guarde la advertencia. Con `reject`, el saldo se evalúa por movimiento, no al final del lote. Leer `tenant_settings.inventory.allow_negative` más adelante solo cambia esa dependencia.
6. **Aislamiento.** La FK no mira el tenant. Por eso el caso de uso valida en el tenant el almacén (el del documento o, si no viene, el por defecto) y los productos. Las referencias a la solicitud y a la línea las aporta y valida `requests`, que es quien orquesta la entrega (ADR-008).
7. **Permisos por tipo.** `delivery_out` → `requests.deliver`; el resto → `inventory.manage`.
8. **Stock en el buscador.** `catalog` declara el puerto `StockReader`, `inventory` lo implementa (`createStockReader`) y la unión vive en `src/composition/catalog.ts`. Un producto sin fila de saldo devuelve `null`, que se ve como «Stock: —».
9. **Stock inicial (E6-H2).** El job `inventory.import-stock` corre en una sola transacción: `FOR UPDATE` sobre el trabajo, `pg_advisory_xact_lock` por tenant (dos importaciones del mismo tenant se serializan), revalidación y `recordMovement` en lotes de 500 con la llave `import:<jobId>:<fila>`. Las filas se ordenan por `productId` **antes** de partirlas en lotes, para mantener el orden global de locks del punto 3. Un producto con cualquier movimiento en el almacén por defecto se rechaza (`already_has_stock`). `import_jobs` es de `catalog`; `inventory` la usa por `createImportJobStore(tx, ['stock'])`.
10. **Sin auditoría aparte.** El libro ya es la auditoría. La entrega audita `request.delivered`.

## Consecuencias
- Como `app_user` puede escribir el saldo, un error de código podría desincronizarlo del libro. Lo mitigan dos cosas: solo el repositorio lo escribe, y una prueba de integración confirma que la suma de los movimientos coincide con el saldo. Una función `security definer` o un trigger quedan como mejora.
- Ninguna política de estas tablas exige `app.user_id`, así que las futuras alertas de stock pueden correr como jobs de sistema (ADR-011).
- Un producto muy pedido concentra los locks en una sola fila; en el MVP es aceptable.
- El lock por tenant del stock inicial no lo toman otros movimientos: una entrega concurrente entre la validación y el insert dejaría un `initial` sobre un producto con historia (el saldo igual cuadra). Si hiciera falta, un índice único parcial `(tenant_id, warehouse_id, product_id) where type = 'initial'` lo blinda en la base.
- `recordMovement` hace 2 consultas por movimiento (~6 ms por fila: 2,000 filas en ~12 s). Una versión por lotes (insert múltiple + un upsert de saldos agregados) queda como mejora.
- El job de stock inicial nunca se ve en `processing` (todo pasa en una transacción); si tarda más del umbral, la pantalla lo muestra estancado, igual que en catálogo. Reintentar es inofensivo: da `already_has_stock`.
