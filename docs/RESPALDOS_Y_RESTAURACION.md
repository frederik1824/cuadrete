# Respaldos externos y restauración

La aplicación conserva respaldos SQLite locales con la política existente (14 diarios, 8 semanales y 6 mensuales). Para copia fuera del VPS configure `BACKUP_ENCRYPTION_KEY` (32 bytes hex o base64) y `BACKUP_RCLONE_REMOTE=<nombre>:<bucket>/<ruta>`. Configure el remote de rclone solo mediante variables de entorno, por ejemplo `RCLONE_CONFIG_<NOMBRE>_TYPE=<tipo>`, `RCLONE_CONFIG_<NOMBRE>_PROVIDER=<proveedor>`, `RCLONE_CONFIG_<NOMBRE>_ACCESS_KEY_ID=<clave>`, `RCLONE_CONFIG_<NOMBRE>_SECRET_ACCESS_KEY=<secreto>` y `RCLONE_CONFIG_<NOMBRE>_ENDPOINT=<endpoint>`; use los campos requeridos por su proveedor y no escriba secretos en archivos del repositorio. Los respaldos cifrados usan AES-256-GCM; el destino se verifica después de copiar y `BACKUP_REMOTE_RETENTION_DAYS` determina el borrado remoto por antigüedad.

Si la copia local queda íntegra pero falla el envío, se conserva como correcta con el detalle `externo: pendiente` y se reintenta con retroceso exponencial en memoria. La alerta `backup-offsite` avisa cuando no hay un envío correcto en las últimas 26 horas. `BACKUP_RCLONE_TIMEOUT_MS` establece el límite por comando (900000 ms por defecto). El envío sigue siendo síncrono y bloquea el hilo mientras sube; su traslado a segundo plano queda pendiente de PM-C6.

`node scripts/restore.mjs respaldo.db.enc --to /var/lib/devs-erp/recuperada.db` descifra a un archivo nuevo y valida `PRAGMA integrity_check`. Para restaurar deliberadamente sobre la ruta viva, detén primero el servicio y usa `--confirm`; el destino debe estar vacío o no existir. Conserva una copia del estado actual antes de sustituirlo.

Ejecuta `node scripts/restore-drill.mjs` para restaurar el respaldo más reciente en un directorio temporal, comprobar integridad y comparar conteos de tablas cuando el respaldo está en claro. Los informes fechados quedan en `docs/bitacora-respaldos/`; para respaldos cifrados registra integridad y conteos restaurados. El proceso elimina su base temporal al terminar.

## Emergencia

1. Detén el servicio y preserva la base dañada y sus archivos WAL/SHM para diagnóstico.
2. Descarga el respaldo cifrado del remote con `rclone copyto` a una ruta temporal; verifica que dispones de la clave correcta.
3. Restaura a un archivo distinto con `scripts/restore.mjs`, revisa el informe de integridad y respalda la base dañada antes de hacer cualquier sustitución.
4. Instala el archivo recuperado en la ruta DB configurada, corrige propietario/permisos, arranca el servicio y revisa `/api/health` y los logs.
5. Anota fecha, objeto recuperado, responsable y resultado en la bitácora.

## Bitácora de ensayos

Los informes generados se guardan en `docs/bitacora-respaldos/`. Ejecutar el ensayo en este entorno requiere respaldos y la clave correspondiente; la ejecución de la entrega se anota cuando exista un respaldo real configurado.
