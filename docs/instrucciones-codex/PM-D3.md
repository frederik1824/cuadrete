# Instrucciones técnicas para Codex — PM-D3: renovación espaciada de la sesión (CUÁDRATE)

Rama: `fix/pm-d3-sesion` (ya creada desde `feature/cuadrate-simple-advanced`). **No cambies de rama, no hagas push ni merge.**
Autorizó el alcance: el propietario del proyecto (2026-10-21: «haz lo más recomendado»). La **facturación electrónica no se toca**. Supervisa y aprueba: Claude (solo revisa; no programa).
Referencias: `RENDIMIENTO_ESCALABILIDAD_CUADRATE.md` (PF-4) y `PLAN_MAESTRO_SEGURIDAD_CUADRATE.md` (PM-D3). Línea base: `cd server && npm test` → **147 pruebas, 147 verdes, 0 `todo`**.

## Problema
`requireAuth` (`server/src/routes/auth.js`, ~líneas 362-376) ejecuta en **cada petición autenticada** un `UPDATE sessions SET expires_at=?` (ventana deslizante de 12 h). Cada `UPDATE` es una confirmación (commit) con sincronización a disco: es ~24× más caro que una lectura en las mediciones y, con la carga estimada, multiplica ~40× las confirmaciones frente a las escrituras de negocio.

## Decisión de diseño del arquitecto (no la cambies)
- **Se implementa solo la renovación espaciada.** **No** implementes ninguna caché de permisos o perfil (el plan la mencionaba): la ganancia es mínima y el riesgo —que una revocación de permisos no sea inmediata— no compensa.
- **Sin cambios de esquema** (nada de columnas nuevas): la última renovación se deduce de `expires_at`, que siempre vale «última renovación + TTL».

## Cambios
En `server/src/routes/auth.js`:
1. Define constantes junto a `sessionExpiry`: el TTL actual (12 h, sin cambiarlo) y `SESSION_RENEW_AFTER_MS`, configurable con la variable de entorno `SESSION_RENEW_MINUTES` (entero > 0; por defecto **5 minutos**; valor inválido → 5).
2. En `requireAuth`, la sesión solo se renueva (el `UPDATE … expires_at`) **si han pasado al menos `SESSION_RENEW_AFTER_MS` desde la última renovación**, es decir, si `Date.parse(expires_at) − Date.now() < TTL − SESSION_RENEW_AFTER_MS`. En caso contrario **no se ejecuta ninguna escritura**.
3. **Sesiones antiguas sin vencimiento** (`expires_at` nulo; ver la prueba de `security.test.js` ~línea 77, que espera que se les asigne un vencimiento): si `expires_at` es nulo o inválido, **sí se renuevan** en la primera petición (no uses una comparación que con `NaN` evite la renovación).
4. Todo lo demás permanece **idéntico**: validación del token, comprobación de vencimiento (con borrado de la sesión vencida y el mismo 401 y mensaje), usuario activo, 2FA del superadministrador, `req.user`, `req.cid`, `req.token`, `req.mfaVerified`, permisos por petición (cada petición sigue leyendo el perfil y los permisos actuales: la revocación sigue siendo inmediata).
5. Efecto aceptado y documentado en un comentario: una sesión puede vencer hasta `SESSION_RENEW_MINUTES` antes de lo que vencía con la renovación en cada petición.
6. No cambies otras rutas de sesión (login, logout, cierre de otras sesiones, cambio de contraseña, etc.).

## Pruebas (archivo nuevo `server/test/session-renewal.test.js`, base temporal; ajusta solo lo estrictamente necesario de pruebas existentes que dependan de la renovación en cada petición, explicando cuál y por qué)
1. **Menos escrituras:** con un disparador (`TRIGGER AFTER UPDATE ON sessions`) que cuente actualizaciones en una tabla auxiliar de la base temporal, 100 peticiones autenticadas seguidas tras iniciar sesión producen **0 actualizaciones de `sessions`** (la sesión es recién creada).
2. **Renueva cuando toca:** si se retrocede `expires_at` para simular una última renovación de hace más de `SESSION_RENEW_MINUTES` (p. ej. `now + 12h − 10 min`), la siguiente petición lo actualiza a ≈ `now + 12h` (tolerancia de pocos segundos) y las siguientes dentro del intervalo no lo vuelven a tocar.
3. **Vencimiento intacto:** una sesión con `expires_at` en el pasado responde 401, con el mismo mensaje, y la sesión se elimina.
4. **Revocación inmediata intacta:** cambiar el rol, el perfil o desactivar al usuario sigue surtiendo efecto en la **siguiente** petición aunque la sesión no se renueve (reutiliza los casos de `tenant-adversarial.test.js`/`permissions.test.js` o replica uno).
5. **2FA:** una sesión de superadministrador sin 2FA verificada sigue rechazada; con 2FA verificada sigue aceptada; la renovación espaciada no altera `mfa_verified_at`.
6. **Configuración:** `SESSION_RENEW_MINUTES` inválida (texto, 0, negativo) usa 5 minutos.

## Criterios de aceptación (todos deben cumplirse)
1. En uso normal, una sesión genera **como máximo una escritura de renovación cada `SESSION_RENEW_MINUTES` minutos** (prueba 1 y 2).
2. Comportamiento de seguridad idéntico: vencimiento, usuario inactivo, 2FA, permisos y revocación inmediata (pruebas 3 a 5 y las existentes `security`, `permissions`, `team`, `tenant-*`).
3. Suite completa verde (147 previas + las nuevas, con los ajustes mínimos justificados), **sin `todo`**; sin cambios de esquema, de cliente ni de facturación electrónica.
4. Medición (reporta números exactos; no bloquea): sentencias por petición de `GET /auth/me` y tiempo medio de 200 peticiones consecutivas antes/después.

## Reglas generales
- No ejecutes nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo bases temporales. No toques el cliente, estilos ni la facturación electrónica (`ecf*.js`, `dgii.js`).
- Sin decisiones fuera de lo descrito; si algo es ambiguo, **detente y repórtalo**.
- Si el sandbox bloquea `.git`, **no insistas con los commits** (Claude los hará). Deja fuera de commits `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/`, `server/database.sqlite`, `docs/instrucciones-codex/`.

## Entrega
`cd server && npm test` (todo en verde). Informe **exacto**: archivos (`git diff --stat`), totales literales de `npm test`, pruebas existentes que hubo que ajustar (cuáles y por qué), mediciones antes/después, decisiones tomadas y lo que no pudiste verificar. No declares éxito sin haber ejecutado las pruebas.
