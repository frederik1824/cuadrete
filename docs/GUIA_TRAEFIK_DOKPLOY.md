# Guía de ajustes en Traefik / Dokploy (PM-D8, parte de infraestructura)

Esta guía es **para el propietario**: Claude no tiene acceso al VPS, a Dokploy ni a Traefik. Todo lo de aquí se hace en Dokploy o en el VPS, y **cada paso se verifica con un comando de solo lectura** antes y después. Las pantallas y etiquetas de Dokploy/Traefik cambian entre versiones: confirma los nombres exactos en la documentación vigente de cada herramienta antes de aplicar nada. Referencias: `RENDIMIENTO_ESCALABILIDAD_CUADRATE.md` (O7, O8), `docs/FICHA_VARIABLES_PRODUCCION.md`, `docs/DESPLIEGUE_DOKPLOY.md`.

> **Regla de oro:** un cambio a la vez, con la verificación hecha antes y después, y anotando la fecha. Si algo empeora, se revierte ese solo cambio. Ninguno de estos ajustes es obligatorio para operar; son mejoras de rendimiento y robustez.

## 1. Compresión (¿la hace la aplicación o Traefik?)
Hoy la **aplicación** comprime (gzip) JSON y HTML mayores de 1 KiB. Si además Traefik comprime, se comprime dos veces (CPU desperdiciada) o, peor, hay cabeceras conflictivas.
1. **Comprobar quién comprime ahora** (desde cualquier equipo, sin credenciales):
   ```bash
   curl -sI -H 'Accept-Encoding: gzip' https://<dominio>/ | grep -i -E 'content-encoding|vary|server'
   ```
   `content-encoding: gzip` indica que **alguien** comprime; no dice quién. Para saber si es la aplicación, en Dokploy mira si el servicio/enrutador tiene un middleware de compresión (`compress`) asignado.
2. **Opción A (recomendada si hay CPU justa):** activar el middleware `compress` en Traefik (etiqueta del router, p. ej. `traefik.http.middlewares.<nombre>-compress.compress=true` y asignarlo al router con `traefik.http.routers.<router>.middlewares=<nombre>-compress`; en Dokploy suele configurarse desde el dominio/avanzado: verifica en su documentación) **y después** definir `DISABLE_COMPRESSION=1` en la aplicación. **Orden obligatorio:** primero Traefik, comprobar con el `curl` anterior que sigue habiendo `content-encoding: gzip`, y solo entonces `DISABLE_COMPRESSION=1`.
3. **Opción B (por defecto, sin cambios):** dejar la compresión en la aplicación y **no** activar el middleware de Traefik.
4. **Verificación posterior:** repetir el `curl`; debe haber **una sola** cabecera `content-encoding` y la respuesta debe ser legible (`curl --compressed -s https://<dominio>/api/health` devuelve `{"ok":true}`).
5. **Reversión:** quitar el middleware de Traefik **y** quitar `DISABLE_COMPRESSION` (o ponerlo vacío) y reiniciar la aplicación.

## 2. Límites de peticiones (el de la aplicación y el de Traefik)
- La aplicación limita por IP: `API_LIMIT_PER_MINUTE` (defecto 2400) y `AUTH_LIMIT_PER_MINUTE`. **No los subas en producción** salvo pruebas de carga controladas; con `TRUST_PROXY=1` el límite usa la IP real del cliente que reenvía Traefik.
- Si varias oficinas salen por una misma IP pública y se topan con el límite, la solución correcta es subir el límite **de la aplicación** de forma moderada y registrar el cambio, no quitarlo.
- Un límite adicional en Traefik (`ratelimit`) es opcional; si lo agregas, que sea **más alto** que el de la aplicación para que no duplique ni oculte los errores 429 de la aplicación.

## 3. Tamaño de cuerpo y tiempos de espera
- Las importaciones usan cuerpos JSON de **hasta 5 MB**. Si Traefik/Dokploy limita el cuerpo de la petición por debajo de eso, las importaciones fallarán con un error genérico: verifica que el límite (si lo hay) sea ≥ 6 MB.
- Los respaldos y las exportaciones pueden tardar. Conviene un tiempo de espera de respuesta del proxy de **al menos 60 s** para las rutas de la aplicación; no lo pongas en «infinito».
- Comprobación (solo lectura): con un archivo de prueba pequeño, sube una importación desde la interfaz y confirma que no devuelve 413/504.

## 4. Cabeceras de seguridad
La aplicación ya envía `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy` y (en producción con HTTPS) `Strict-Transport-Security`. **Que Traefik no las duplique ni las sobrescriba.**
```bash
curl -sI https://<dominio>/ | grep -i -E 'strict-transport|content-security|x-frame|x-content-type|referrer|permissions'
```
Cada cabecera debe aparecer **una sola vez**. Si ves duplicados, quita el middleware de cabeceras de Traefik para esas mismas cabeceras.

## 5. Comprobación de salud y reinicios
- Usa `GET /api/health` (responde `{"ok":true}`) como comprobación de salud del contenedor en Dokploy.
- Tras PM-D5, el arranque con la configuración sin cambios tarda menos de un segundo con miles de empresas; en un despliegue que cambie los datos por defecto puede tardar decenas de segundos. Por eso configura la comprobación de salud con **un periodo de gracia de arranque de al menos 60 s** para que Dokploy no marque el contenedor como caído durante ese primer arranque.
- Despliega siempre con la **verificación previa**: respaldo verificado (`scripts/pre-deploy-backup.mjs`) y revisión de las migraciones pendientes (`schema_version` en `GET /api/platform/health`).

## 6. Recursos del contenedor
- Documentado: 1 vCPU y 3,8 GB de RAM (sin verificar en vivo; usa `scripts/vps-baseline.sh`). El límite de memoria planeado para el contenedor es **768 MB**: la aplicación usó unos 380 MB con 7.500 facturas en desarrollo; **no pongas un límite menor de 512 MB**.
- Si el contenedor se reinicia por falta de memoria (`docker inspect` → `OOMKilled: true`), súbelo antes de buscar otra causa.
- Comprobación (solo lectura): `GET /api/platform/metrics` (superadministrador) muestra `memory.rss` y los ajustes de SQLite efectivos (`sqlite`, desde PM-D8).

## 7. Registros (logs)
- Que Docker/Dokploy **rote** los registros (tamaño máximo y número de archivos) para que no llenen el disco; el registro de la aplicación puede contener rutas y mensajes de error pero **no** secretos (los secretos nunca se registran).
- Plantilla de rotación del sistema: `deploy/logrotate`.

## 8. Qué anotar después de cada cambio
Fecha, qué se cambió, valor anterior, valor nuevo, comando de verificación y resultado. Guárdalo en `docs/bitacora-respaldos/` (junto con las pruebas de restauración) o en tu propio registro de cambios de infraestructura.
