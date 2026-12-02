# Guías de uso de LinkUs

Una hoja por rol, para el personal de la empresa. Escritas para usuarios no técnicos.

## Guías
- [Solicitante](solicitante.md): crea y sigue solicitudes de almacén.
- [Almacén](almacen.md): aprueba, corrige líneas, registra entregas y revisa el stock.
- [Aprobador](aprobador.md): decide las solicitudes que esperan su aprobación.
- [Administrador](administrador.md): usuarios, catálogo, stock inicial, aprobaciones y empresa.

## Dirección de LinkUs
- [URL de LinkUs]
- Es el único lugar donde se escribe la dirección. Las guías dicen "la dirección de LinkUs que te compartieron".
- Antes de entregar las guías, reemplaza el marcador por la dirección real.

## Cómo exportar a PDF
- Abre la guía en GitHub o en la vista previa de Markdown de VS Code.
- Elige Imprimir y luego Guardar como PDF. Cada guía cabe en una hoja A4.

## Mantenimiento
- Los textos entre « » se copian tal cual de `src/ui/messages/es-PE.ts`.
- Revisa estas guías en cada release que toque ese archivo, el menú, los botones del detalle o los correos.
- Si para un cliente se configura una tolerancia de reaprobación distinta de 0 %, actualiza el texto sobre cuando sube el monto en las guías de almacén y aprobador.
- Mejora de producto: el correo «sin aprobadores» dice «Quedó detenida hasta que se corrija la política», pero corregir la política no la desbloquea (se anula y se recrea).
- Mejora pendiente: la app escribe «Pedir cambio» en el botón y «Pedir cambios» en el diálogo y en la línea de tiempo. Unificarlo en es-PE.ts y luego actualizar las guías.
