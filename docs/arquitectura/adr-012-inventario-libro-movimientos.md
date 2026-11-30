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
9. **Sin auditoría aparte.** El libro ya es la auditoría. La entrega audita `request.delivered`.

## Consecuencias
- Como `app_user` puede escribir el saldo, un error de código podría desincronizarlo del libro. Lo mitigan dos cosas: solo el repositorio lo escribe, y una prueba de integración confirma que la suma de los movimientos coincide con el saldo. Una función `security definer` o un trigger quedan como mejora.
- Ninguna política de estas tablas exige `app.user_id`, así que las futuras alertas de stock pueden correr como jobs de sistema (ADR-011).
- Un producto muy pedido concentra los locks en una sola fila; en el MVP es aceptable.
