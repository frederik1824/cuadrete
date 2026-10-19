# Despliegue de CUÁDRATE en el VPS con Dokploy

Estado verificado el 19/10/2026 (solo lectura sobre el VPS `72.62.167.179`, Ubuntu 24.04, **1 vCPU, 3.8 GB RAM**, 48 GB de disco).
Este documento reemplaza a `docs/DESPLIEGUE.md` para ESTE servidor: el VPS ya ejecuta **Dokploy + Traefik** en los puertos 80/443, así que no se debe instalar Caddy/nginx ni correr Node directamente. `DESPLIEGUE.md` sigue siendo válido para un VPS limpio sin Dokploy.

## Qué hay hoy en el VPS
- Panel de Dokploy en `https://admin.devsdesign.cloud` (también `:3000`). Traefik con certificados Let's Encrypt automáticos.
- Aplicaciones: `devsdesign.cloud`, `api.devsdesign.cloud` (puerto publicado 3001), `cmdcore`, relay de Devs_Deks. Uso de memoria total ≈ 1.5 GB de 3.8 GB.
- Seguridad (aplicada el 19/10/2026): firewall UFW activo (22, 80, 443/tcp+udp, 3000, 3001), fail2ban para SSH (5 intentos/10 min → 1 h). SSH por contraseña sigue habilitado a propósito (solo hay una llave autorizada). Respaldos de la configuración previa: `/root/sshd_config.bak-*` y `/root/iptables-antes-*.rules`.

## Qué incluye el repositorio para desplegar
- `Dockerfile` (multi-etapa, Node 24, usuario sin privilegios `node`, `HEALTHCHECK` a `/api/health`, datos en el volumen `/data`) y `.dockerignore`.
- `deploy/dokploy.env.example`: lista de variables (sin valores).
- Probado localmente el 19/10/2026: la imagen construye, arranca sana, rechaza arrancar sin las variables de producción, y los datos persisten al recrear el contenedor. **No se ha probado todavía dentro del VPS ni con Dokploy.** La imagen local pesa ≈ 516 MB (arm64); en el VPS se construirá para x86_64.

## Decisiones que hay que tomar antes de publicar
1. **Origen del código.** Este repositorio es local y no tiene remoto. Dokploy necesita una de estas rutas: (a) un repositorio Git privado (GitHub/GitLab/Gitea) al que Dokploy tenga acceso; (b) construir la imagen en tu equipo y subirla a un registro; (c) copiar los fuentes al VPS y construir allí. Recomendado: (a).
2. **Dominio.** `cuadrate.cloud` aún no está comprado. Mientras tanto se puede usar un subdominio de `devsdesign.cloud` (p. ej. `erp.devsdesign.cloud`) o el dominio temporal que ofrece Dokploy (`*.traefik.me`). Estructura prevista: `cuadrate.cloud` (comercial), `app.` (ERP), `api.` (integraciones), `ayuda.` (soporte). La aplicación sirve interfaz y API desde el mismo contenedor, así que `app.` basta por ahora; `api.` y `ayuda.` requieren desarrollo adicional.
3. **Revisión legal.** No activar `LEGAL_ENFORCE_FINAL` ni abrir al público sin la revisión de los textos legales (ver `docs/LEGAL_RIESGOS_PUBLICOS.md` si existe en la rama). No registrar clientes reales antes de eso.
4. **Capacidad.** Con 1 vCPU y 1.5 GB ya en uso, CUÁDRATE cabe para pruebas y pocos clientes; para uso comercial amplio conviene ampliar el VPS o separar la base. SQLite no admite varias réplicas: mantener **1 réplica**.
5. **SMTP real** (verificación de correo y recuperación de contraseña dependen de él).

## Pasos (cuando se decida el origen y el dominio)
1. En Dokploy → Create Project `cuadrate` → Application (Git o Docker según la decisión 1). Build type: **Dockerfile**, ruta `./Dockerfile`, contexto `.`.
2. Environment: pegar `deploy/dokploy.env.example` con valores reales (claves con `openssl rand -hex 32`; guardarlas en un gestor de secretos: **si se pierde `SECRETS_ENCRYPTION_KEY` o `MFA_ENCRYPTION_KEY` no se pueden descifrar certificados ni 2FA**).
3. Mounts → Volume `cuadrate-data` montado en `/data`. Activar los respaldos de volumen de Dokploy hacia un destino **fuera del VPS** (S3/rclone) y programar prueba de restauración.
4. Advanced → límites: memoria 768 MB, 1 réplica. Domains → host elegido, puerto 4000, HTTPS con Let's Encrypt.
5. Deploy. Verificar `https://HOST/api/health` → `{"ok":true,...}` y que el contenedor quede `healthy`.
6. Crear el superadministrador (una sola vez) dentro del contenedor: `PLATFORM_EMAIL=… PLATFORM_PASSWORD=… PLATFORM_NAME=… node scripts/provision-platform-admin.mjs` (ver el script para los nombres exactos de variables) y activar su 2FA en el primer acceso.
7. Prueba de humo: registrar una empresa de prueba, verificar el correo, elegir modo, emitir una factura de prueba, y un respaldo + restauración.

## Reversión
Dokploy conserva despliegues anteriores (Rollback por versión). Los datos viven en el volumen `cuadrate-data`, separado de la imagen. Para quitar CUÁDRATE: detener la aplicación en Dokploy y, solo si se desea, borrar el volumen (irreversible: respaldar antes).
