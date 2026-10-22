# Instrucciones técnicas para Codex — PM-C1: respaldos con envío externo que no acumula copias (CUÁDRATE)

Rama: `fix/pm-c1-respaldos` (ya creada desde `feature/cuadrate-simple-advanced`, que contiene todo lo anterior). **No cambies de rama, no hagas push ni merge.**
Autorizó el alcance: el propietario del proyecto (2026-10-21: «empezar solo por PM-C1»). Supervisa y aprueba: Claude (solo revisa; no programa).
Referencias: `BACKUP_DISASTER_RECOVERY_CUADRATE.md` (BD-1, §4, §10 V2) y `PLAN_MAESTRO_SEGURIDAD_CUADRATE.md` (PM-C1). Línea base: `cd server && npm test` → **141 pruebas, 141 verdes, 0 `todo`**.

## Problema (reproducido)
1. El `Dockerfile` **no instala `rclone`**: `runRclone` falla con «rclone no está instalado» (`server/src/backup-offsite.js:43`).
2. Cuando falla el envío externo, `createBackup` (`server/src/backup.js`, ~línea 81) lanza **después** de verificar la copia local: la copia se conserva pero se registra como `error`. El programador (`startBackupScheduler`, ~líneas 183-199) solo cuenta respaldos con `status='ok'`, así que **crea otra copia completa en cada ciclo horario**; `applyRetention` solo gestiona copias válidas, por lo que las de error no se limpian nunca. Experimento: 4 intentos fallidos → 4 copias completas, 0 correctas. Con una base de varios GB esto llena el disco y tumba toda la plataforma.

## Reglas generales
- Solo los archivos indicados. **Sin cambios de esquema** (nada de columnas, tablas ni índices nuevos; `backup_log.status` solo admite `ok|error`, así que el estado «envío pendiente» se guarda en la columna libre `detail`). Sin migraciones, sin tocar datos existentes.
- No toques el cliente, estilos ni diseño. No cambies la lógica fiscal ni nada fuera de respaldos y su alerta.
- No ejecutes nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo bases temporales (`mkdtemp`).
- Sin decisiones fuera de lo descrito; si algo es ambiguo o exige salirte del alcance, **detente y repórtalo**.
- Estilo del código circundante (mensajes en español). Si el sandbox bloquea `.git`, **no insistas con los commits** (Claude los hará). Deja fuera de commits `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/`, `server/database.sqlite`, `docs/instrucciones-codex/`.

## Cambios

### 1) `Dockerfile` — instalar `rclone` en la etapa `runtime`
Añade, antes de `USER node`, la instalación desde los repositorios de Debian (la imagen base es `node:24-bookworm-slim`):
`RUN apt-get update && apt-get install -y --no-install-recommends rclone ca-certificates && rm -rf /var/lib/apt/lists/*`
No cambies nada más de la imagen (usuario no-root, `HEALTHCHECK`, volumen, etc.). Si Docker está disponible en tu entorno, comprueba `docker build` y `docker run --rm <imagen> rclone version`; **si no puedes ejecutar Docker, dilo explícitamente** (Claude lo verificará).

### 2) `server/src/backup.js` — estado «copia local correcta, envío externo pendiente»
Define las marcas (constantes exportadas) para el campo `detail` del registro de respaldo:
- `EXTERNAL_OK = 'externo: correcto'`
- `EXTERNAL_PENDING = 'externo: pendiente'` (seguida opcionalmente de `' — ' + mensaje de error recortado a 300 caracteres`)
- Sin `BACKUP_RCLONE_REMOTE` configurada: `detail` sigue siendo `null` (comportamiento actual).

Cambia `createBackup({ kind, now, ship = shipBackup })` (la dependencia `ship` es **inyectable** para las pruebas):
1. Tras `VACUUM INTO` y la comprobación de integridad (sin cambios), **si el envío externo falla, la copia local sigue siendo un respaldo correcto**: se registra `status='ok'` con `detail = EXTERNAL_PENDING + …`. **No** se registra error y **no** se lanza.
2. Si el envío tiene éxito: `status='ok'`, `detail = EXTERNAL_OK`.
3. Los fallos de `VACUUM INTO` o de integridad siguen igual: se elimina el archivo y se registra `status='error'`.
4. **Guarda de espacio libre** antes de crear la copia (con `fs.statfsSync(BACKUP_DIR)`): si el espacio disponible es menor que `1,5 ×` el tamaño actual del archivo de la base **o** menor que el porcentaje mínimo configurado (`ALERT_DISK_FREE_PERCENT`, por defecto 0,10, el mismo umbral de `alerts.js`), no se crea ningún archivo y se registra `status='error'` con `detail` «Espacio insuficiente para el respaldo». La función de espacio debe ser **inyectable** (`statfs`) para las pruebas.

Añade `retryPendingShipments({ now, ship = shipBackup } = {})` (exportada):
- Busca respaldos `status='ok'` cuyo `detail` empiece por `EXTERNAL_PENDING` y que **aún existan en disco**; toma el **más reciente** (uno por ciclo).
- Reintenta `ship(...)` con retroceso exponencial **en memoria** (primer reintento a los 15 min, luego 30, 60, 120… con tope de 6 h; se reinicia al reiniciar el proceso). Si tiene éxito, **actualiza** el `detail` de esa fila de `backup_log` a `EXTERNAL_OK`; si falla, actualiza el mensaje del `detail` manteniendo `EXTERNAL_PENDING`.
- No debe lanzar excepciones hacia el programador (las registra con `recordSchedulerError` y `console.error` como el resto).

Refactoriza el cuerpo del programador en una función **exportada** `runBackupCycle({ now = new Date(), ship, statfs } = {})` que haga, en este orden: (a) si no hay respaldo correcto en las últimas 24 h → `createBackup({ kind: 'auto', … })` y luego `applyRetention`; (b) `retryPendingShipments(...)`. `startBackupScheduler` solo programa llamadas a esa función (mismos intervalos que hoy: primera a los 30 s y luego cada hora; **no cambies los intervalos**).

`listBackups()` debe incluir `detail` también para las filas correctas (hoy solo lo trae el registro de errores); es un campo adicional en la respuesta de `GET /api/backups`.

### 3) `applyRetention` — proteger la copia pendiente más reciente
Nunca elimines la copia **pendiente de envío más reciente** (la que aún no está en el almacén externo), además de las protecciones actuales («último respaldo y último íntegro»). Las demás copias pendientes siguen sujetas a la retención normal (así el espacio queda acotado aunque el destino esté caído durante semanas).

### 4) `server/src/backup-offsite.js` — tiempo límite de `rclone`
`runRclone` pasa a usar `spawnSync(..., { timeout })` con tiempo límite configurable `BACKUP_RCLONE_TIMEOUT_MS` (por defecto 900000 = 15 min; valor inválido → por defecto). Un tiempo agotado debe producir un error claro («rclone superó el tiempo límite») tratado como cualquier otro fallo de envío. No cambies el cifrado ni el formato del archivo.

### 5) `server/src/alerts.js` — alerta de envío externo atrasado
Si `BACKUP_RCLONE_REMOTE` está configurada y **no existe ningún respaldo con `detail = EXTERNAL_OK` en las últimas 26 horas**, añade el problema `['backup-offsite', 'Respaldo externo pendiente', 'No hay un respaldo enviado al almacén externo en las últimas 26 horas.']`. Sin `BACKUP_RCLONE_REMOTE` configurada no se alerta. Mantén las alertas actuales (`backup-stale`, `backup-failed`, …) tal cual.

### 6) Documentación (`docs/RESPALDOS_Y_RESTAURACION.md`, `deploy/dokploy.env.example`)
Documenta: cómo configurar el destino de `rclone` **solo con variables de entorno** (`RCLONE_CONFIG_<NOMBRE>_TYPE`, `_PROVIDER`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_ENDPOINT`, etc.; `BACKUP_RCLONE_REMOTE=<nombre>:<bucket>/<ruta>`), sin escribir valores reales (marcadores `<…>`); el nuevo estado «envío pendiente», la alerta `backup-offsite`, `BACKUP_RCLONE_TIMEOUT_MS`, y que el envío sigue siendo síncrono (bloquea el hilo mientras sube: pendiente de PM-C6). Añade a `dokploy.env.example` solo comentarios/variables vacías.

## Pruebas (archivo nuevo `server/test/backup-offsite-failure.test.js`; extiende `backup.test.js`/`alerts.test.js` solo si hace falta; usa bases y directorios temporales)
1. **Fallo del destino sin acumulación (V2):** con `ship` inyectado que siempre falla, ejecuta `runBackupCycle` **24 veces** avanzando `now` una hora cada vez: debe quedar **exactamente 1 archivo `.db`** en el directorio, con `status='ok'` y `detail` que empieza por `EXTERNAL_PENDING`, y **0 filas `error`**.
2. **Recuperación del destino:** tras la prueba 1, con `ship` que ahora funciona, el siguiente ciclo (respetando el retroceso con `now` suficientemente adelantado) marca la copia como `EXTERNAL_OK`.
3. **Retención:** con varias copias y la más reciente pendiente, `applyRetention` no la elimina aunque quede fuera de las ventanas; las pendientes antiguas sí pueden eliminarse.
4. **Guarda de espacio:** con `statfs` inyectado que informa poco espacio, no se crea ningún archivo y queda una fila `error` con el mensaje de espacio insuficiente; con espacio suficiente se crea normalmente.
5. **Alerta:** con `BACKUP_RCLONE_REMOTE` configurada y solo copias pendientes antiguas, `checkAlerts` incluye `backup-offsite`; con una copia `EXTERNAL_OK` reciente, no; sin `BACKUP_RCLONE_REMOTE`, nunca.
6. **Sin destino externo:** sin `BACKUP_RCLONE_REMOTE`, `detail` queda `null` y todo se comporta como antes (las pruebas existentes de `backup.test.js` siguen verdes sin modificarlas, salvo el campo `detail` adicional si afecta a alguna comparación literal).
7. **Tiempo límite:** `runRclone` con un ejecutor/falso temporizador que agota el tiempo produce el error esperado (usa el parámetro `executor` ya existente en `runRclone`).
8. **Dockerfile:** una prueba de texto que confirme que la etapa `runtime` instala `rclone` (comprobación simple, complementaria a la verificación real del contenedor).

## Criterios de aceptación (todos deben cumplirse)
1. Tras 24 ciclos horarios con el destino caído quedan **≤ 1 copia local por día**, estado correcto con marca de pendiente y alerta `backup-offsite` activa; **ninguna acumulación**.
2. Cuando el destino se recupera, el siguiente ciclo envía la copia pendiente más reciente y la marca como correcta.
3. La retención nunca borra la copia pendiente más reciente ni el último respaldo íntegro.
4. Sin espacio libre suficiente no se crean copias y se registra y alerta el fallo.
5. El `Dockerfile` instala `rclone`; la imagen construye (o se declara que no pudo verificarse) y `rclone version` funciona como usuario `node`.
6. Suite completa verde (141 previas + las nuevas), **sin `todo`**; sin cambios de esquema; sin cambios en el cliente.
7. Comportamiento sin `BACKUP_RCLONE_REMOTE` idéntico al actual.

## Entrega
1. `cd server && npm test` (todo en verde). Para el `Dockerfile`: `docker build` si está disponible.
2. Informe **exacto**: archivos modificados (`git diff --stat`), totales literales de `npm test`, resultado del `docker build`/`rclone version` (o que no se pudo), decisiones tomadas y lo que no pudiste verificar. No declares éxito sin haber ejecutado las pruebas.
