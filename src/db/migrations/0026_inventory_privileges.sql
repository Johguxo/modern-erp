-- Grants de app_user para las tablas de inventario (ADR-004 §11, E6-H1). La 0000 da
-- select/insert/update/delete por defecto: aquí se quita lo que la web no debe hacer.

-- Libro de movimientos: solo insert y lectura (CLAUDE.md regla 7).
revoke update, delete on stock_movements from app_user;
--> statement-breakpoint

-- Saldo: nunca se borra; solo cambian la cantidad y la fecha (el upsert de recordMovement).
revoke update, delete on stock_levels from app_user;
--> statement-breakpoint
grant update (quantity, updated_at) on stock_levels to app_user;
