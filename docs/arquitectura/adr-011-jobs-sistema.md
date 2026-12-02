# ADR-011 – Jobs de sistema por tenant

**Fecha:** 29 nov 2026 · **Estado:** aceptada

## Contexto
E5-H3 agrega el primer job que no dispara una persona: el cron horario `approvals.reminders`. Recorre los tenants, revisa los pasos de aprobación vencidos y escribe eventos. `withTenant` exige un `userId` (ADR-004) y `resolveJobCtx` reconstruye el `ctx` de un usuario. Un job de sistema no tiene usuario, y tampoco debe saltarse RLS para escribir.

## Decisión
1. **`SystemCtx` y `withSystemTenant`.**
   - `SystemCtx` es `{tenantId, requestId}`, junto a `PlatformCtx` (ADR-007), en `src/shared/context.ts`.
   - `withSystemTenant({tenantId}, fn)` abre una transacción con `app_user` y fija solo `app.tenant_id` (`set_config(..., true)`). Antes valida que el valor sea un UUID.
   - RLS sigue siendo la segunda defensa, y los repositorios filtran por `tenantId` igual que siempre.
2. **Listado entre tenants.** Saber qué tenants tienen trabajo exige leer fuera de RLS. Se hace con `getDbAdmin()` en un caso acotado (ADR-004 §9):
   - solo lee ids (`tenant_id` de pasos `pending` vencidos en tenants activos);
   - vive en `approvals/infrastructure` y solo lo usa el worker;
   - no escribe ni audita.
3. **Un tenant por transacción.** El job recorre los tenants en un bucle. Cada uno corre en su propia transacción corta, dentro de un `try/catch`. Si un tenant falla, queda en el log y el bucle sigue con los demás. Los tenants en solo lectura o suspendidos se omiten. Un lock por tenant (`pg_try_advisory_xact_lock`) evita que dos corridas se pisen.
4. **Programación.** `JobRuntime.schedule` envuelve `boss.schedule(name, cron, payload, {tz: 'UTC'})`. Es idempotente por nombre: con varios workers sale un solo job por hora. Los jobs de cron no se reintentan (`retryLimit 0`), porque la corrida siguiente cubre lo pendiente.
5. **Efectos después del commit.** Los correos se encolan después del commit de cada tenant, con los ids de los eventos escritos, por la cola de avisos (ADR-010). El `userId` del payload es el primer destinatario, que puede ver el SOF como asignado.

## Consecuencias
- Ninguna política RLS nueva puede exigir `app.user_id` en las tablas que tocan los jobs de sistema (`approval_steps`, `approval_events`, `approval_instances`, `approval_policies`, `tenant_settings`, `memberships`). Si hiciera falta, se agrega una excepción explícita para el contexto de sistema. Lo vigila la prueba de integración de `withSystemTenant`.
- Los próximos jobs de sistema (alertas de stock en E6, limpieza de importaciones) siguen este patrón: listado con admin acotado y `withSystemTenant` por tenant.
- El reparto en un job por tenant queda como mejora si crece el número de tenants.
- **Solo para el worker:** `withSystemTenant` vive en `@/db/system`; el listado entre tenants y el handler del cron se exportan desde el subpath `@/modules/approvals/worker`, no desde el `index.ts`; la composición está en `@/composition/reminders`. Nada de eso se puede importar desde `src/app`, `src/ui`, `src/shared` ni desde otros módulos. Lo vigila la regla de ESLint `WORKER_ONLY`.
- **Selección de pasos:** el filtro de vencimiento corre en SQL, antes del límite de 500 por corrida. Así, los pasos que ya recibieron su recordatorio no le quitan lugar a los nuevos. La franja del último recordatorio se toma de `data.slot`, y si falta, de `created_at`. El dominio puro (`isReminderDue`) es la regla de referencia y una prueba de integración confirma que el SQL coincide con él.
- **Riesgos aceptados en el MVP:**
  - el correo del recordatorio se lee con el contexto del primer destinatario; si ese usuario deja de ser miembro antes del envío, ese día no sale, aunque la línea de tiempo diga «Recordatorio enviado»;
  - puede salir el recordatorio de un paso que alguien acaba de decidir;
  - si el worker está caído a la hora en punto, se pierde esa franja y la cubre la siguiente.
