# Plan E7-H4 · Guías de 1 página por rol (solo ese criterio)

Fuera de alcance: tenant Genrent real e importación, política de aprobación (necesitan datos del cliente).

## Formato
- Markdown en `docs/guias/`: `README.md` (índice, URL con marcador `[URL de LinkUs]`, cómo exportar a PDF, revisar en cada release que toque es-PE.ts), `solicitante.md`, `almacen.md`, `aprobador.md`, `administrador.md`.
- ≤ 350–400 palabras, sin capturas, cabe en A4. Textos de la app entre «» copiados tal cual de `src/ui/messages/es-PE.ts`. Tuteo. Solo `##` y listas.
- Bloque común: entrar, contraseña olvidada, primera vez (invitación, 7 días); leyenda de estados.
- Línea inicial: «Si tienes varios roles, lee también…».

## Contenido por rol
- **Solicitante:** crear SOF (catálogo, cantidad, equipo por línea, total automático, ruta de aprobación, enviar/guardar borrador), seguir en Bandeja, cambios solicitados → reenviar, anular, descargar PDF, correos, FAQ.
- **Almacén:** aprobar («Aprobar», «Pedir cambio», «Rechazar»), corregir línea, registrar entrega (no se deshace), stock («—» ≠ 0), correos, FAQ (sin entregas parciales ni ajustes). Catálogo: remite a guía admin.
- **Aprobador:** desde correo/celular o bandeja, decidir, aviso de corrección y reconfirmación, correos, FAQ.
- **Administrador:** Usuarios (invitar, roles, desactivar, invitaciones), Catálogo e importación Excel, stock inicial (una vez), Aprobaciones, Empresa, anular/corregir/entregar, correo «sin aprobadores», FAQ (límite de plan, solo lectura, ≥1 admin). No asignar rol «Compras» (sin permisos).
- No documentar lo que la app no hace (Microsoft, WhatsApp/Teams, tablero, entregas parciales, ajustes, cadenas por monto, roles personalizados, etc.).

## Otros cambios
- `E7-calidad-despliegue.md`: marcar solo el 3.er criterio + nota; Estado sigue «en curso».
- `operacion.md` §E paso 4: compartir las guías exportadas a PDF.
- PR con `Refs #34` (no `Closes`).

## Verificación
Grep de cada «…» en es-PE.ts; menú contra `nav-items.ts` y `ROLE_PERMISSIONS`; botones contra `request-actions.ts`; correos contra `plan-notifications.ts`; vista de impresión A4. Sin pruebas automáticas.

## Decisiones
Nombres de rol de la app; admin = Administrador del cliente (no SuperAdmin); URL en un solo marcador; sin capturas; «Pedir cambio» como en el botón (anotar inconsistencia con «Pedir cambios»).
