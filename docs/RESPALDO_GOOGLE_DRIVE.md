# Respaldos externos en Google Drive — guía de configuración

Decisión del propietario (2026-10-21): **la copia externa de los respaldos irá a Google Drive**. Esta guía la configura el propietario (Claude no puede entrar a su cuenta de Google ni debe recibir credenciales). Referencias: `BACKUP_DISASTER_RECOVERY_CUADRATE.md` (§4), `docs/RESPALDOS_Y_RESTAURACION.md`, PM-C1/PM-C2.

> **Reglas de oro.** (1) **Nunca pegues claves, tokens ni el JSON de la cuenta de servicio en el chat ni en el repositorio**: se configuran solo como variables de entorno en Dokploy. (2) Los respaldos **ya salen cifrados** (AES-256-GCM, `BACKUP_ENCRYPTION_KEY`) antes de subir: Google solo ve archivos `.enc` ilegibles. (3) Una copia no está validada hasta que se **restaura** (ver §5).

## 1. Qué protege Google Drive y qué no (decisión informada)
| Aspecto | Drive | Consecuencia |
|---|---|---|
| Copia fuera del VPS | Sí | Resuelve el riesgo principal (todo en un VPS) |
| Cifrado | Cifrado propio por CUÁDRATE antes de subir + el de Google | Google no puede leer el contenido |
| Inmutabilidad (Object Lock) | **No existe** | Quien tenga las credenciales del VPS puede borrar los archivos |
| Papelera | Lo borrado por `rclone` va a la papelera ~30 días (si no se vacía) | Margen de recuperación, no una garantía |
| Réplica continua del WAL (PM-C5) | **No compatible** con Drive | El RPO sigue siendo diario; la réplica continua exigiría otro almacén |
| Cuota | La del plan de Google que uses | Conviene una carpeta/unidad dedicada |

**Mitigación recomendada (copia 3, sin costo):** una copia **«jalada» desde tu Mac** con una credencial **solo de lectura** (§6): así existe una copia que el VPS no puede borrar.

## 2. Elige el tipo de acceso (según tu cuenta de Google)
**Confirmado por el propietario (2026-10-21): la cuenta es Google Workspace.** Eso habilita las dos opciones; la **recomendada es la A** (cuenta de servicio + Unidad compartida, sin caducidad de tokens). Dos opciones, en orden de preferencia:
- **Opción A (recomendada): cuenta de servicio + Unidad compartida.** Sin caducidad de tokens. Requiere Workspace (las Unidades compartidas).
- **Opción B: OAuth de usuario con tu propio «Client ID»** con la pantalla de consentimiento en **«Interno»** (Workspace) o **«En producción»**. **Cuidado:** si queda en modo **«Pruebas»**, el token **caduca a los 7 días** y los respaldos externos empezarían a fallar sin aviso (la alerta `backup-offsite` lo detectaría a las 26 h).

Verifica los pasos en la documentación vigente de rclone (`rclone.org/drive`) porque Google cambia las pantallas.

## 3. Opción A — cuenta de servicio (pasos)
1. En Google Cloud Console crea un proyecto (p. ej. `cuadrate-respaldos`) y **activa la «Google Drive API»**.
2. Crea una **cuenta de servicio** y una **clave JSON**. Guarda el archivo JSON **fuera del repositorio** (gestor de claves; ver `docs/CUSTODIA_DE_CLAVES.md`).
3. En Google Drive crea una **Unidad compartida** (p. ej. `CUADRATE-respaldos`) y **añade la cuenta de servicio** como miembro con rol **«Gestor de contenido»**.
4. Anota el **ID de la Unidad compartida** (el final de su URL).
5. En Dokploy → Environment de la aplicación, añade (nombre del remoto `GDRIVE`):
```
RCLONE_CONFIG_GDRIVE_TYPE=drive
RCLONE_CONFIG_GDRIVE_SCOPE=drive
RCLONE_CONFIG_GDRIVE_TEAM_DRIVE=<ID de la Unidad compartida>
RCLONE_CONFIG_GDRIVE_SERVICE_ACCOUNT_CREDENTIALS=<contenido completo del JSON, en una sola línea>
BACKUP_RCLONE_REMOTE=GDRIVE:respaldos
BACKUP_ENCRYPTION_KEY=<clave de 32 bytes en hex: ver docs/CUSTODIA_DE_CLAVES.md>
```
(El `scope` mínimo para Unidades compartidas es `drive`; no uses `drive.file` con cuentas de servicio sobre carpetas compartidas.)

## 4. Opción B — OAuth de usuario (pasos)
1. En Google Cloud Console crea el proyecto, activa la Drive API y crea un **ID de cliente OAuth («Aplicación de escritorio»)**. En la pantalla de consentimiento elige **«Interno»** (Workspace) o publica la app **«En producción»**; **nunca la dejes en «Pruebas»**.
2. Instala `rclone` en tu Mac (`brew install rclone`) y ejecuta `rclone authorize "drive" "<client_id>" "<client_secret>" --drive-scope drive.file`; autoriza en el navegador con la cuenta que guardará los respaldos. Copia el **token JSON** que imprime.
3. En Dokploy añade:
```
RCLONE_CONFIG_GDRIVE_TYPE=drive
RCLONE_CONFIG_GDRIVE_SCOPE=drive.file
RCLONE_CONFIG_GDRIVE_CLIENT_ID=<client_id>
RCLONE_CONFIG_GDRIVE_CLIENT_SECRET=<client_secret>
RCLONE_CONFIG_GDRIVE_TOKEN=<token JSON en una sola línea>
BACKUP_RCLONE_REMOTE=GDRIVE:CUADRATE-respaldos
BACKUP_ENCRYPTION_KEY=<clave de 32 bytes en hex>
```
(`drive.file` limita a `rclone` a los archivos que él mismo crea; es el alcance mínimo para esta opción.)

## 5. Verificación obligatoria (antes de confiar en la copia)
1. **Prueba de acceso (en tu Mac, con los mismos datos del remoto):** `rclone lsd GDRIVE:` lista sin error; `rclone mkdir GDRIVE:respaldos` crea la carpeta.
2. **Respaldo manual:** como superadministrador con 2FA, crea un respaldo manual (Respaldos → «Crear respaldo»). Su estado debe quedar **«externo: correcto»** (campo `detail` en `GET /api/platform/backups`); si dice «externo: pendiente», revisa el mensaje y las credenciales.
3. **Existe en Drive:** en la carpeta aparece `devs_erp-AAAAMMDD-HHMMSS.db.enc` con tamaño > 0.
4. **Restauración de prueba (la que valida la copia):** descarga ese `.enc` en tu Mac y ejecuta, con **la misma** `BACKUP_ENCRYPTION_KEY`, `node scripts/restore.mjs ARCHIVO.db.enc --to /tmp/prueba-restauracion.db`; debe terminar con «Base restaurada y verificada». Anota fecha y resultado en `docs/bitacora-respaldos/` (hoy no existe). Repite **cada mes**.
5. **Alerta:** simula un fallo (credencial inválida en un entorno de prueba) y comprueba que llega la alerta `backup-offsite` (variable `PLATFORM_ALERT_EMAIL` y SMTP configurados).

## 6. Copia 3 «jalada» desde tu Mac (recomendada, solo lectura)
1. Crea una **credencial distinta de solo lectura** (cuenta de servicio con rol «Lector» en la Unidad compartida, o un token OAuth con `drive.readonly`) y guárdala **solo en tu Mac**.
2. Programa (por ejemplo semanal, con `launchd` o a mano): `rclone copy GDRIVE_RO:respaldos ~/Respaldos-CUADRATE --max-age 8d`.
3. Tu Mac debe tener **FileVault activado** (cifra el disco) porque guarda copias y claves.
4. Esta copia no puede ser borrada desde el VPS aunque este se comprometa.

## 7. Limitaciones conocidas (hasta PM-C6)
- La subida usa `rclone` de forma **síncrona**: mientras sube, el servidor no atiende peticiones (hasta 15 min como máximo por intento; `BACKUP_RCLONE_TIMEOUT_MS`). Con bases pequeñas son segundos.
- Los reintentos son por hora si falla; hay alerta a las 26 h sin envío correcto.
- Drive no ofrece bloqueo de objetos: la protección contra borrado malicioso depende de la papelera de 30 días y de la copia 3.

## 8. Qué necesito de ti (sin secretos)
Ya confirmaste que la cuenta es **Google Workspace** y que **no habrá un segundo proveedor por ahora** (la copia 3 será la de tu Mac, §6). Dime únicamente: (1) la opción elegida (**A recomendada** o B); (2) cuando hagas la prueba de §5, si el estado quedó «correcto» o el mensaje de error de `detail`.
