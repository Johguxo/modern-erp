-- Grants de app_user para `files` (ADR-004 §11, E5-H1). La 0000 da select/insert/update/delete por
-- defecto: aquí se quita lo que la web no debe hacer. La fila describe un archivo ya subido y no se
-- edita ni se borra (una versión nueva del PDF es otra fila con otra ruta); solo insert y lectura.
revoke update, delete on files from app_user;
