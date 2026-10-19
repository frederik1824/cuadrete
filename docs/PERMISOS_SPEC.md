# Permisos por perfil — especificación (Lote 5b)

Objetivo: reemplazar el rol provisional `cashier` y la dualidad admin/usuario por **perfiles configurables** con permisos por módulo, aplicados en el servidor (la interfaz solo refleja lo que el servidor permite).

## 1. Modelo

- Tabla `role_profiles`: `id, company_id, name, description, permissions TEXT (JSON), is_system INTEGER, created_at`.
- `users.profile_id INTEGER REFERENCES role_profiles(id)` (nueva columna). `users.role` se conserva por compatibilidad: `admin` ⇒ acceso total siempre; los demás usan su perfil.
- **Módulos** (clave): `sales` (ventas e ingresos), `purchases` (compras y gastos), `contacts`, `inventory`, `banks`, `accounting`, `reports`, `settings`, `pos`, `fixed_assets`, `ecf`.
- **Niveles** por módulo: `none` < `read` < `write`. JSON ejemplo: `{"sales":"write","contacts":"read","pos":"write"}`; un módulo ausente = `none`.
- **Perfiles de sistema** creados por empresa (`is_system=1`, no se pueden borrar; sí se pueden editar los no-administrador):
  - *Administrador*: todo `write` (no editable).
  - *Contador*: `accounting`, `reports`, `banks`, `fixed_assets` en `write`; `sales`, `purchases`, `contacts`, `inventory` en `read`; `settings` `none`.
  - *Vendedor*: `sales` `write`, `contacts` `write`, `inventory` `read`, `reports` `none`.
  - *Cajero*: solo `pos` `write`.
  - *Solo lectura*: todo `read` excepto `settings` `none`.
- Migración: usuarios con `role='cashier'` → perfil *Cajero*; `role='user'` → *Vendedor* (conserva acceso actual razonable, ver nota); `role='admin'` → *Administrador*. **Nota de compatibilidad:** hoy los usuarios `user` acceden a casi todo; la migración no debe quitarles acceso sin aviso → asignarles un perfil creado como *Usuario (acceso completo)* con todo `write` salvo `settings`, y dejar que el administrador los reasigne.

## 2. Aplicación en el servidor

- Middleware `requirePermission` montado después de `requireAuth` que mapea **prefijo de ruta → módulo** y **método → nivel** (GET = `read`; POST/PUT/PATCH/DELETE = `write`). Tabla explícita en un archivo nuevo `server/src/permissions.js`. Una ruta que no esté en la tabla debe **denegarse** (403) para no-administradores (lista blanca, no lista negra), salvo `/auth/*`.
- Respuesta de denegación: `403 {"error": "No tienes permiso para esta sección."}`.
- `GET /api/auth/me` devuelve además `permissions` (objeto resuelto) y `profile` `{id, name}`.
- Endpoints (solo administrador): `GET/POST/PUT/DELETE /api/profiles`; `PUT /api/users/:id` acepta `profile_id`. No se puede borrar un perfil con usuarios asignados; no se puede quitar el último administrador.
- El rol del POS: el cajero sigue limitado a `/api/pos/*` mediante su perfil.

## 3. Interfaz

- Configuración → **Perfiles y permisos**: lista de perfiles, editor con matriz módulos × nivel (ninguno / lectura / edición), botón duplicar. Usuarios → selector de perfil.
- Menú lateral y botones: ocultar módulos con `none`; ocultar acciones de crear/editar/anular cuando el nivel es `read`. El servidor sigue siendo la autoridad.
- Redirección: un usuario sin acceso a una ruta ve la pantalla "Sin permiso" (no una pantalla en blanco ni un error de consola).

## 4. Pruebas obligatorias (`server/test/permissions.test.js`)

- Matriz de acceso por perfil sobre rutas representativas de cada módulo (200 vs 403).
- Ruta nueva no listada ⇒ 403 para no-administrador.
- Migración: cajero → perfil Cajero; usuarios existentes conservan acceso.
- No borrar perfil en uso; no dejar la empresa sin administrador.
- El barrido `playwright-cli` con un usuario *Vendedor* no muestra módulos ocultos ni genera errores de consola.

## 5. Fuera de alcance de este lote

Permisos por registro (p. ej. solo mis facturas), 2FA, SSO. Recuperación de contraseña y bitácora van en el mismo lote pero como tareas separadas (ver `ESTADO_ACTUAL.md`).
