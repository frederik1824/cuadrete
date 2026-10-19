# Respaldos externos y restauración

La aplicación conserva respaldos SQLite locales con la política existente (14 diarios, 8 semanales y 6 mensuales). Para copia fuera del VPS configure `BACKUP_ENCRYPTION_KEY` (32 bytes hex o base64), instale `rclone`, cree un remote y defina `BACKUP_RCLONE_REMOTE` (por ejemplo `archivo:devs-erp/prod`). Los respaldos cifrados usan AES-256-GCM; el destino se verifica después de copiar y `BACKUP_REMOTE_RETENTION_DAYS` determina el borrado remoto por antigüedad. El código no ejecuta una conexión de rclone sin que se solicite.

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
