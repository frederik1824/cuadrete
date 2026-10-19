# Respaldos automáticos de la base de datos — especificación

Problema: hoy no existe ningún respaldo; toda la contabilidad vive en un solo archivo SQLite (`server/devs_erp.db`).

## 1. Mecanismo

- Archivo nuevo `server/src/backup.js`. Copia consistente **en caliente** con `VACUUM INTO '<destino>'` (apto para WAL y con el servidor en uso; **no** copiar el archivo `.db` con `cp`).
- Carpeta de destino: variable de entorno `BACKUP_DIR` (por defecto `server/backups/`), creada con permisos `0700`. Nombre: `devs_erp-AAAAMMDD-HHMMSS.db`. **`backups/` debe añadirse a `.gitignore`** (nunca a git).
- Verificación posterior a cada copia: abrir el respaldo en solo lectura y ejecutar `PRAGMA integrity_check` (debe devolver `ok`); si falla, borrar el archivo y registrar el error.
- **Retención:** 14 diarios + 8 semanales (el del domingo) + 6 mensuales (el día 1); el resto se elimina automáticamente. Nunca borrar el último respaldo válido.
- **Programación** (solo si el módulo se ejecuta como servidor principal, igual que `runDue`): al arrancar, si el último respaldo tiene más de 24 h, crear uno (tras 30 s de espera); luego revisar cada hora y crear uno nuevo si pasaron ≥ 24 h. Timer con `.unref()`, errores capturados y registrados con `console.error`.
- Registro: tabla `backup_log (id, file, size_bytes, kind 'auto'|'manual', status 'ok'|'error', detail, created_at)`.

## 2. API (solo administrador)

- `GET /api/backups` → lista `[{file, size_bytes, created_at, kind, status}]` + `{dir_configured, last_ok_at, next_due_at}`.
- `POST /api/backups` → respaldo manual (responde 201 con el registro).
- `GET /api/backups/:file/download` → descarga (validar `:file` contra la lista de archivos existentes; **sin rutas relativas** ni `..`).
- **No** se expone restauración por API (un restore con el sistema en uso es peligroso). Se documenta el procedimiento manual en `docs/RESTAURAR.md`: detener el servidor, copiar el respaldo a `server/devs_erp.db` (borrar `-wal`/`-shm`), arrancar, verificar con `PRAGMA integrity_check`.
- Los respaldos son accesibles solo para el perfil que tenga `settings: write` (ver `PERMISOS_SPEC.md`); mapear `/api/backups` al módulo `settings`.

## 3. Interfaz

Configuración → **Respaldos**: estado (último respaldo correcto, próximo, carpeta), botón "Respaldar ahora", tabla de respaldos con descarga, aviso en rojo si el último respaldo correcto tiene más de 48 h o la carpeta no es escribible. Advertencia visible: "Guarda también copias fuera de este equipo (disco externo o nube)".

## 4. Pruebas obligatorias (`server/test/backup.test.js`)

- Crear respaldo → archivo existe, `integrity_check` = ok, contiene las mismas tablas/filas (comparar conteos de `companies`, `sales_docs`).
- Retención: con fechas simuladas deja 14 diarios + 8 semanales + 6 mensuales y respeta "nunca borrar el último válido".
- Descarga rechaza `../`, nombres inexistentes y no administradores (403).
- Respaldo en caliente mientras otra conexión escribe no falla ni corrompe.
