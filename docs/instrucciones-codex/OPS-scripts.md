# Instrucciones técnicas para Codex — OPS: aprovisionamiento del superadministrador y script de medición del VPS (CUÁDRATE)

Rama: `fix/ops-scripts` (ya creada desde `feature/cuadrate-simple-advanced`). **No cambies de rama, no hagas push ni merge.**
Autorizó el alcance: el propietario del proyecto (2026-10-21: segundo superadministrador y verificación del VPS sin darme acceso). La **facturación electrónica no se toca**. Supervisa y aprueba: Claude (solo revisa; no programa).
Referencias: `docs/SEGUNDO_SUPERADMIN.md`, `docs/VERIFICACION_VPS_Y_DOCKER.md`, `docs/FICHA_VARIABLES_PRODUCCION.md`. Línea base: `cd server && npm test` → **150 pruebas, 150 verdes, 0 `todo`**.

## Reglas generales
- **Sin cambios de esquema.** No toques la lógica de la aplicación fuera de los dos entregables. Sin migraciones. No toques el cliente, estilos ni la facturación electrónica (`ecf*.js`, `dgii.js`).
- **Ningún secreto** en código, pruebas ni salidas: las contraseñas de prueba deben ser valores sintéticos obvios y las pruebas no deben imprimirlas.
- No ejecutes nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo bases temporales (`DB_PATH` temporal).
- Sin decisiones fuera de lo descrito; si algo es ambiguo, **detente y repórtalo**.
- Si el sandbox bloquea `.git`, **no insistas con los commits** (Claude los hará). Deja fuera de commits `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/`, `server/database.sqlite`, `docs/instrucciones-codex/`.

## Entregable 1 — `scripts/provision-platform-admin.mjs`: segundo superadministrador sin empresa duplicada

**Problema:** hoy cada ejecución crea una **empresa nueva** con el RNC de la entidad (`server/legal/entity.json`) más su usuario administrador. Un segundo superadministrador dejaría **dos empresas con el mismo RNC** (MT-2 prohíbe eso en el registro y la edición de empresa, y el receptor e-CF resuelve por RNC).

**Cambio (mantén el contrato de entrada: `PLATFORM_EMAIL`, `PLATFORM_PASSWORD`, `PLATFORM_NAME`, y la contraseña nunca se imprime):**
1. Si el usuario con `PLATFORM_EMAIL` ya existe → comportamiento actual (no modifica nada, mensaje igual).
2. Si **no existe** y **ya hay una empresa de plataforma** —definida como la empresa de algún usuario cuyo correo (en minúsculas) esté en la variable `PLATFORM_ADMIN_EMAILS` (lista separada por comas; compárala normalizada)— entonces **no se crea empresa**: se crea el usuario `role='admin'` en **esa empresa**, con el perfil «Administrador» de esa empresa, `email_verified_at` establecido y el hash de la contraseña (mismas validaciones: mínimo 8 caracteres, distinta del correo). Mensaje: «Superadministrador creado en la empresa de plataforma existente: …».
3. Si no existe y **no hay** empresa de plataforma → comportamiento actual (crea empresa y usuario), sin cambios.
4. **Exige** que `PLATFORM_EMAIL` esté en `PLATFORM_ADMIN_EMAILS` **cuando esa variable está definida** (si no está, sale con un mensaje claro y código ≠ 0: sin eso la cuenta no sería reconocida como superadministradora). Si la variable no está definida, solo avisa por consola y continúa (compatibilidad con el primer aprovisionamiento).
5. Respeta el cupo de usuarios del plan si el código ya lo hace para altas normales; **la empresa de plataforma usa el plan `custom`** (sin límites), así que no debería bloquear; si hay una función de validación de cupo reutilizable, no la fuerces si no se usa hoy en este script (no cambies planes).
6. Mensaje final como hoy: indica que debe **activar el 2FA** en su primer acceso y cambiar la contraseña.

**Pruebas** (archivo nuevo `server/test/provision-platform-admin.test.js`; ejecuta el script con `child_process` y una base temporal, `DB_PATH` temporal y `PLATFORM_*` sintéticas; verifica con SQL):
- Primer aprovisionamiento: 1 empresa + 1 usuario.
- Segundo aprovisionamiento con otro correo (ambos en `PLATFORM_ADMIN_EMAILS`): **sigue habiendo 1 empresa** y 2 usuarios `admin` en ella; **ningún RNC duplicado** en `companies`.
- Reejecutar con el mismo correo: no cambia nada.
- Correo fuera de `PLATFORM_ADMIN_EMAILS` (con la variable definida) → falla con código ≠ 0 y no crea nada.
- La contraseña **no aparece** en stdout/stderr en ningún caso.
- Los dos usuarios pueden iniciar sesión en la aplicación (hash válido) y el segundo queda reconocido como superadministrador (usa la ruta de `/api/auth/login`: debe responder `mfa_required` con `mfa_setup_required`).

## Entregable 2 — `scripts/vps-baseline.sh`: medición de solo lectura del VPS

Script **POSIX `sh`** (sin dependencias; Linux como objetivo, tolerante si algún comando no existe o no hay permisos: imprime «no disponible» y sigue). Salida legible en texto plano a stdout con secciones y marca de tiempo. **No** instala nada, **no** modifica configuración, **no** reinicia servicios, **no** lee secretos ni contenido de bases de datos.

Secciones (cada comando con su propia comprobación de existencia y salida acotada):
1. **Sistema:** fecha UTC, `uname -a`, `/etc/os-release` (nombre y versión), `uptime`.
2. **CPU y carga:** `nproc`, modelo de `lscpu` (si existe), promedio de carga.
3. **Memoria y swap:** `free -m`, `swapon --show` (si existe).
4. **Disco:** `df -h` y `df -i` (sistemas de ficheros reales), `lsblk -d -o NAME,SIZE,ROTA,TYPE` si existe.
5. **Procesos:** los 10 mayores por memoria **solo con nombre del comando y %MEM/%CPU** (sin argumentos de línea de comandos, que pueden contener secretos).
6. **Red:** puertos en escucha (`ss -tln`, solo dirección:puerto, sin procesos); resumen `ss -s`.
7. **Docker (si está disponible):** `docker ps` con nombre, imagen, estado; por contenedor, límites de memoria/CPU (`docker inspect` con formato) y `docker stats --no-stream`; `docker system df`. **Sin** imprimir variables de entorno completas ni montajes con rutas sensibles más allá del nombre del volumen.
8. **Aplicación (contenedor cuyo nombre contenga «cuadrate», o la variable `CUADRATE_CONTAINER`):** variables de entorno **por nombre** de esta lista —`NODE_ENV, APP_URL, ALLOWED_ORIGINS, TRUST_PROXY, REQUIRE_EMAIL_VERIFICATION, PLATFORM_ADMIN_EMAILS, DB_PATH, BACKUP_DIR, BACKUP_RCLONE_REMOTE, BACKUP_ENCRYPTION_KEY, SECRETS_ENCRYPTION_KEY, MFA_ENCRYPTION_KEY, PLATFORM_SMTP_HOST, PLATFORM_SMTP_FROM, PLATFORM_ALERT_EMAIL, HEARTBEAT_URL, AUTO_PURGE, ALLOW_DEMO_REGISTER, DISABLE_COMPRESSION, ECF_TRUSTED_CA_PEM_DIR, LEGAL_ENFORCE_FINAL, SESSION_RENEW_MINUTES, API_LIMIT_PER_MINUTE, AUTH_LIMIT_PER_MINUTE, RCLONE_CONFIG_GDRIVE_TYPE`— imprime **solo** `NOMBRE: definida` o `NOMBRE: vacía` o `NOMBRE: no definida`, **nunca el valor** (con una excepción: para `NODE_ENV`, `TRUST_PROXY`, `AUTO_PURGE`, `ALLOW_DEMO_REGISTER`, `DISABLE_COMPRESSION` y `REQUIRE_EMAIL_VERIFICATION` sí se puede imprimir el valor porque no son secretos; documéntalo en un comentario). Salud: `curl -fsS -m 5 http://127.0.0.1:${PORT:-4000}/api/health` (solo el JSON de salud).
9. **Datos y respaldos (solo metadatos):** tamaño de la base y de su `-wal`, número de archivos `devs_erp-*.db*` de respaldo, tamaño total y **fecha del más reciente** (`ls -l`/`stat`, sin leer contenido), accesible vía `docker exec` en el contenedor de la aplicación o en la ruta indicada por la variable `CUADRATE_DATA_DIR` si se ejecuta en el host.
10. **Latencia de sincronización a disco:** crea un directorio temporal con `mktemp -d` y escribe **un archivo de 8 MB** en bloques de 4 KiB con sincronización (`dd … bs=4k count=2048 oflag=dsync`) midiendo el tiempo; reporta ms por escritura sincronizada; **siempre** limpia el temporal (`trap` en salida y errores). Si `dd` no soporta `oflag=dsync`, indica «no disponible».
11. **Cuenta de demostración (solo si `sqlite3` existe y se puede leer la base):** `SELECT COUNT(*) FROM users WHERE lower(email)='demo@devs.do'` en modo **solo lectura** (`sqlite3 -readonly`); imprime únicamente el número.

Requisitos de seguridad del script: `set -u`; sin `eval`; ningún comando que escriba fuera del directorio temporal; no usar `sudo`; todo comando con tiempo límite razonable si `timeout` existe; el script debe poder ejecutarse con permisos de usuario normal.

**Pruebas/verificación (obligatorias):** (a) `sh -n scripts/vps-baseline.sh` sin errores; (b) ejecútalo en esta máquina (macOS) y confirma que **termina sin error**, imprime todas las secciones (con «no disponible» donde corresponda) y **limpia** su temporal; (c) prueba de seguridad: define variables de entorno falsas con valores centinela (p. ej. `BACKUP_ENCRYPTION_KEY=CENTINELA_SECRETO_123` y `PLATFORM_SMTP_HOST=centinela-host`) y comprueba con una prueba automatizada (`server/test/vps-baseline.test.js`, que ejecuta el script con `child_process`) que **ninguna salida contiene los valores centinela** de las variables secretas y que `NODE_ENV` sí se muestra; (d) verifica que no se creó ningún archivo fuera del directorio temporal.

## Criterios de aceptación (todos deben cumplirse)
1. Provisionar dos superadministradores deja **una sola empresa de plataforma** y sin RNC duplicado.
2. El script de medición no imprime valores de secretos (prueba con centinelas), termina sin error y limpia lo temporal.
3. Suite completa verde (150 previas + las nuevas), **sin `todo`**; sin cambios de esquema, de cliente ni de facturación electrónica.

## Entrega
`cd server && npm test` (todo en verde). Informe **exacto**: archivos (`git diff --stat`), totales literales de `npm test`, salida de `sh -n` y de la ejecución local del script (resumida, sin datos del equipo que no quieras exponer), decisiones tomadas y lo que no pudiste verificar (no se puede probar en un VPS Linux real). No declares éxito sin haber ejecutado las pruebas.
