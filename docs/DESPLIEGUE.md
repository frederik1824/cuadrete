# Despliegue en Ubuntu VPS

1. Contrata el VPS y configura DNS `A` (y `AAAA` si existe IPv6) hacia su IP. Abre solo SSH, HTTP y HTTPS: `sudo ufw allow OpenSSH`, `sudo ufw allow 80/tcp`, `sudo ufw allow 443/tcp`, `sudo ufw enable`.
2. Instala Node.js compatible con `node:sqlite` (Node 22 o superior) y Git. Crea un usuario de servicio sin privilegios y rutas persistentes:
   `sudo adduser --system --group --home /opt/devs-erp devserp` y `sudo install -d -o devserp -g devserp /opt/devs-erp /var/lib/devs-erp /var/log/devs-erp`.
3. Clona el repositorio en `/opt/devs-erp`, instala dependencias con `npm --prefix server ci` y `npm --prefix client ci`, y compila el frontend con `npm --prefix client run build`.
4. Copia `deploy/.env.production.example` a `/etc/devs-erp.env`, edítalo y restríngelo (`sudo chown root:devserp /etc/devs-erp.env && sudo chmod 640 /etc/devs-erp.env`). Configura `NODE_ENV=production`, `APP_URL`, `PLATFORM_ADMIN_EMAILS`, las claves de MFA/secretos, SMTP, `DB_PATH=/var/lib/devs-erp/prod.db` y `BACKUP_DIR=/var/lib/devs-erp/backups`. Genera claves con `openssl rand -hex 32`; guarda copias seguras fuera del VPS.
5. Configura almacenamiento remoto con `rclone config` usando un proveedor S3, SFTP o WebDAV, establece `BACKUP_RCLONE_REMOTE` y `BACKUP_ENCRYPTION_KEY`. Instala rclone; las operaciones externas muestran un error claro si falta. No expongas `rclone.conf` a usuarios del sistema.
6. Instala Caddy y copia `deploy/Caddyfile` a `/etc/caddy/Caddyfile`, definiendo `APP_DOMAIN` para el servicio Caddy. Valida con `sudo caddy validate --config /etc/caddy/Caddyfile` y recarga Caddy. Alternativamente instala Nginx, adapta `deploy/nginx.conf` y configura certificados TLS.
   Express comprime con gzip JSON y HTML mayores de 1 KiB y los recursos estáticos. Se puede apagar con `DISABLE_COMPRESSION=1` si el proxy termina la compresión; evita compresión duplicada en ambos niveles. Los recursos con hash usan caché inmutable por un año y `index.html` se revalida.
7. Instala `deploy/devs-erp.service` en `/etc/systemd/system/devs-erp.service`; ejecuta `sudo systemctl daemon-reload && sudo systemctl enable --now devs-erp`. La unidad usa usuario sin privilegios y reinicio automático. Si mantienes logs en archivo, adapta la ruta de salida y activa `deploy/logrotate` en `/etc/logrotate.d/devs-erp`.
8. En la primera puesta en marcha crea el superadministrador con variables de un solo uso: `PLATFORM_EMAIL=... PLATFORM_PASSWORD=... PLATFORM_NAME=... node scripts/provision-platform-admin.mjs`. Habilita 2FA y confirma acceso al panel.
9. Comprueba `curl -fsS https://tu-dominio/api/health`, `sudo systemctl status devs-erp`, `sudo journalctl -u devs-erp -n 100`, el correo con `node scripts/check-mail.mjs destinatario@dominio`, la creación del respaldo y su ensayo con `node scripts/restore-drill.mjs`.
10. Para publicar una actualización, ejecuta `scripts/deploy.sh` desde un checkout limpio. Guarda y prueba el procedimiento de recuperación antes de operar con clientes.

La simulación de despliegue en este entorno no sustituye una prueba en VPS limpia. Los secretos de producción y las cuentas DNS, SMTP, almacenamiento y monitor se preparan fuera del código.

## Entorno de pruebas aislado

Para una instancia staging use su propio servicio, dominio, `APP_ENV=staging`, `DB_PATH`, `BACKUP_DIR`, claves y destino de respaldos distintos de producción. Cree una copia segura con `node scripts/make-staging-copy.mjs /ruta/produccion.db /var/lib/devs-erp/staging.db`; el proceso no sobrescribe destinos, sustituye campos personales, limpia sesiones y borra configuración de correo/e-CF. Configure `STAGING_MAIL_ALLOWLIST` solo con buzones de QA. Compile la interfaz con `npm --prefix client run build -- --mode staging` para mostrar el banner. Para una instalación vacía, ejecute `DB_PATH=/var/lib/devs-erp/staging.db node scripts/seed-staging.mjs`. Nunca apunte el servicio staging al archivo de producción.
