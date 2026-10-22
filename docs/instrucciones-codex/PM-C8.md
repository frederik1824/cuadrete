# Instrucciones técnicas para Codex — PM-C8: migraciones versionadas con respaldo previo (CUÁDRATE)

Rama: `fix/pm-c8-migraciones` (ya creada desde `feature/cuadrate-simple-advanced`). **No cambies de rama, no hagas push ni merge.**
Autorizó el alcance: el propietario del proyecto (2026-10-21: «haz lo más recomendado»; PM-C8 quedó decidido como **Sí** en `CHECKLIST_DECISIONES_CUADRATE.md`). La **facturación electrónica no se toca**. Supervisa y aprueba: Claude (solo revisa; no programa).
Referencias: `BACKUP_DISASTER_RECOVERY_CUADRATE.md` (BD-10), `PLAN_MAESTRO_SEGURIDAD_CUADRATE.md` (PM-C8). Línea base: `cd server && npm test` → **152 pruebas, 152 verdes, 0 `todo`**.

## Problema
El esquema cambia al arrancar con `addColumn` y `CREATE … IF NOT EXISTS` dispersos en `db.js` y otros módulos: **no hay versión del esquema, ni respaldo previo, ni forma de saber qué cambios se aplicaron**. Un cambio que falle a mitad deja la base en un estado parcial en producción. Los siguientes cambios de esquema del plan (llaves de idempotencia, bitácora de auditoría, índices únicos de numeración) necesitan un mecanismo seguro.

## Decisión de diseño del arquitecto (no la cambies)
- **No reescribas ni muevas el esquema legado** (`CREATE TABLE IF NOT EXISTS`, `addColumn`, índices actuales): sigue ejecutándose como hoy. Este trabajo añade **un mecanismo para los cambios FUTUROS**, versionado con `PRAGMA user_version` (que en `node:sqlite` es **transaccional**: se revierte con el `ROLLBACK`; está verificado). **Sin tablas nuevas**.
- Estado inicial: una base existente tiene `user_version = 0`. La primera migración del registro es una **línea base vacía** («baseline 2026-10»: no cambia nada) para fijar `user_version = 1` en bases existentes y en las nuevas.

## Cambios
### 1) Módulo nuevo `server/src/migrations.js`
- `MIGRATIONS`: arreglo ordenado de `{ id, name, up(db) }` con ids consecutivos desde 1. Solo la migración 1 (línea base, `up` sin efectos) por ahora. Comentario al inicio explicando el patrón **expandir y contraer**: cada migración debe ser compatible con la versión anterior de la aplicación (agregar, no quitar), y las operaciones destructivas solo en un despliegue posterior y con aprobación.
- `runMigrations({ db, backupDir, migrations = MIGRATIONS, statfs = fs.statfsSync, now = new Date(), log = console })` (exportada; dependencias **inyectables** para las pruebas):
  1. Lee `PRAGMA user_version`. Si es **igual** al último id → no hace nada.
  2. Si es **mayor** que el último id conocido (la base es más nueva que el código, p. ej. tras revertir la imagen): `log.warn` una vez con un mensaje claro; **continúa** salvo que `STRICT_SCHEMA_VERSION=1`, en cuyo caso lanza un error y la aplicación no arranca.
  3. Si hay migraciones pendientes y la base **ya tiene datos** (existe alguna fila en `companies`): **antes de aplicar nada** crea un **respaldo previo** con `VACUUM INTO` en `backupDir`, con nombre `premigracion-v<versión_actual>-a-v<versión_objetivo>-<AAAAMMDD-HHMMSS>.db` (**debe NO coincidir** con el patrón de respaldos `devs_erp-AAAAMMDD-HHMMSS.db`, para que la retención automática normal no lo borre ni lo cuente como respaldo diario), con permisos `0600`, y verifica `PRAGMA integrity_check`. Si el respaldo falla (integridad, error) **o no hay espacio** (la misma regla que la guarda de `backup.js`: libre ≥ 1,5 × tamaño de la base y por encima del porcentaje mínimo `ALERT_DISK_FREE_PERCENT`, por defecto 0,10) → **aborta con un error claro y no aplica ninguna migración** (falla cerrado). En una base **vacía/nueva** no se crea respaldo.
  4. Aplica cada migración pendiente **en orden, cada una en su propia transacción** (`BEGIN IMMEDIATE` … `COMMIT`) y fija `PRAGMA user_version = <id>` **dentro de esa misma transacción**. Si `up` lanza una excepción: `ROLLBACK`, `user_version` queda en el valor anterior, se lanza un error que **incluye** el id/nombre de la migración, el mensaje original y la ruta del respaldo previo (si existe). Registra con `log.info` cada migración aplicada.
  5. **Limpieza:** conserva solo los **5 respaldos previos más recientes** (`premigracion-*.db`); nunca toca otros archivos.
- Exporta también `LATEST_SCHEMA_VERSION`.

### 2) `server/src/index.js`
Tras `migrateSecrets(db)` y **después** de la inicialización legada ya existente (justo antes o después del recorrido de empresas existente, en un punto donde el esquema legado ya esté creado), llama a `runMigrations({ db, backupDir: BACKUP_DIR })` (importa `BACKUP_DIR` de `backup.js`). Un error de migración **impide arrancar** (deja que la excepción detenga el proceso: es el comportamiento deseado «falla cerrado»).

### 3) Visibilidad
Añade `schema_version` (número de `PRAGMA user_version`) a la respuesta de `platformHealth()` (`server/src/alerts.js`) — campo adicional; no cambies nada más de esa función.

### 4) Script `scripts/pre-deploy-backup.mjs` (respaldo verificado antes de un despliegue)
Uso: `node scripts/pre-deploy-backup.mjs [ruta/de/la.db] [--out directorio]`. Por defecto usa `DB_PATH` y `BACKUP_DIR`. **No modifica** la base de origen (la abre en solo lectura y usa `VACUUM INTO` hacia un archivo nuevo `predeploy-<AAAAMMDD-HHMMSS>.db`, permisos `0600`, **sin sobrescribir** nada existente), verifica `PRAGMA integrity_check`, calcula el **SHA-256** y escribe junto al archivo un `predeploy-….db.sha256` (formato `hash  nombre`). Imprime una línea JSON `{ archivo, bytes, sha256, integridad: "ok" }` y sale con código ≠ 0 ante cualquier fallo. Aplica la misma guarda de espacio libre. **No** envía nada a ningún sitio.

## Pruebas (archivo nuevo `server/test/migrations.test.js`, bases y directorios temporales; usa las dependencias inyectables)
1. **Base nueva:** tras arrancar, `user_version = LATEST_SCHEMA_VERSION` y **no** se creó respaldo previo.
2. **Base con datos en versión 0:** la línea base se aplica, `user_version` pasa a 1 y existe **un** `premigracion-v0-a-v1-*.db` válido (`integrity_check` ok y mismos recuentos de tablas que el origen); el nombre **no** coincide con el patrón de respaldos diarios y `listBackups()` no lo lista.
3. **Migración que falla** (lista inyectada con una migración que crea una tabla y luego lanza): **rollback total** (la tabla no existe, `user_version` intacto, datos intactos), error con id/nombre/ruta del respaldo, y el respaldo previo existe.
4. **Migración exitosa** inyectada (añade una tabla): se aplica una vez; reejecutar es no-op e idempotente; `user_version` correcto; varias migraciones se aplican en orden y una que falla en la segunda deja la primera aplicada y la segunda revertida.
5. **Sin espacio** (`statfs` inyectado): aborta con error claro, no aplica nada, no crea el respaldo.
6. **Base más nueva que el código:** advierte y continúa; con `STRICT_SCHEMA_VERSION=1` lanza.
7. **Limpieza:** con 7 respaldos previos de prueba conserva exactamente los 5 más recientes y no borra otros archivos del directorio.
8. **Script `pre-deploy-backup.mjs`:** produce archivo + `.sha256` coherente (recalcula el hash y coincide), `integrity_check` ok, **no modifica** la base de origen (comparación de recuentos/PRAGMAs), no sobrescribe, y falla con código ≠ 0 si no existe la base.
9. Todas las pruebas existentes (incluida `tenant-sql-guard`: el nuevo código no debe añadir SQL de negocio sin filtro de empresa; si añade consultas de sistema, usa las que no tocan tablas con `company_id` salvo `SELECT COUNT(*) FROM companies`; si esa sentencia hace saltar `tenant-sql-guard`, **añade su entrada a la lista con la razón «migración de arranque»** y repórtalo).

## Criterios de aceptación (todos deben cumplirse)
1. Las migraciones futuras se aplican de forma **atómica y versionada**; una que falla no deja la base a medias y detiene el arranque con un error útil.
2. Antes de aplicar migraciones en una base con datos existe siempre un respaldo previo **verificado** (o no se aplica nada).
3. El respaldo previo no interfiere con la retención ni con la alerta de respaldos diarios.
4. El esquema legado y todo el comportamiento actual quedan **idénticos** (suite completa verde, 152 previas + las nuevas, **sin `todo`**); sin cambios de cliente ni de facturación electrónica.
5. Medición (reporta números exactos; no bloquea): tiempo de arranque con una base de unos MB antes/después (debe ser despreciable cuando no hay migraciones pendientes).

## Reglas generales
- No ejecutes nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo bases temporales. No toques el cliente, estilos ni la facturación electrónica (`ecf*.js`, `dgii.js`).
- Sin decisiones fuera de lo descrito; si algo es ambiguo, **detente y repórtalo**.
- Si el sandbox bloquea `.git`, **no insistas con los commits** (Claude los hará). Deja fuera de commits `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/`, `server/database.sqlite`, `docs/instrucciones-codex/`.

## Entrega
`cd server && npm test` (todo en verde). Informe **exacto**: archivos (`git diff --stat`), totales literales de `npm test`, decisiones tomadas y lo que no pudiste verificar. No declares éxito sin haber ejecutado las pruebas.
