# Instrucciones técnicas para Codex — MT-4, MT-5, MT-6, MT-7, MT-9 y MT-10 (CUÁDRATE)

Rama: `fix/mt-restantes` (ya creada desde `feature/cuadrate-simple-advanced`). **No cambies de rama, no hagas push ni merge.**
Autorizó el alcance: el propietario del proyecto (2026-10-21, "procede con todas"). Supervisa y aprueba: Claude (solo revisa; no programa).
Referencia: `SEGURIDAD_MULTITENANT_CUADRATE.md` (§3.4–§3.10). Línea base: `cd server && npm test` → 128 pruebas, 128 verdes, 0 `todo`.

## Reglas generales
- Solo los archivos indicados en cada punto. No toques estilos, animaciones, diseño ni nada del cliente salvo MT-9.
- Un solo cambio de esquema autorizado: **MT-6** añade una columna nullable con el patrón existente `addColumn(...)` (idempotente). Nada más de esquema; **sin triggers, sin índices nuevos, sin borrar ni modificar datos existentes**.
- No ejecutes nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo pruebas con bases temporales.
- Sin decisiones fuera de lo descrito. Si algo es ambiguo o exige salirte del alcance, **detente y repórtalo**.
- Estilo del código circundante (mensajes en español, `HttpError`, `h(...)`, `get/run/all`). Cada punto debe dejar la suite completa en verde antes del siguiente.
- Un commit por punto, mensaje en español `fix(seguridad): MT-N …`, terminado con `Co-Authored-By: Codex <noreply@openai.com>`. **Deja fuera de los commits** `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/`, `server/database.sqlite`, `docs/instrucciones-codex/`.

---

## MT-4 — Registro cerrado de rutas exentas de permisos (sin cambiar el comportamiento en ejecución)

**Problema:** `requirePermission` (`server/src/permissions.js`) deja pasar por prefijo `/api/legal`, `/api/account`, `/api/tours`, `/api/notifications`, `/api/platform`, `/api/support` y `/api/subscription`; una ruta nueva bajo esos prefijos nace sin control de permisos.

**Cambio (no altera ninguna respuesta actual):**
1. En `server/src/permissions.js` exporta `EXEMPT_ROUTE_REGISTRY`: arreglo de objetos `{ method, path, guard }` con **todas** las rutas actuales (método + ruta completa con `:param`, p. ej. `/api/platform/companies/:id/purge`) que hoy quedan exentas por esos prefijos, y `guard` = texto breve con la autorización propia que las protege (`'companyAdmin'`, `'requirePlatformAdmin (router)'`, `'filtra por req.cid'`, `'requiere sesión; datos propios del usuario'`, etc.). Descubre las rutas con el mismo mecanismo que `server/test/tenant-sweep.test.js` (interceptar `express.application.use`) y **lee el código de cada ruta para escribir el `guard` correcto; no inventes**. Si una ruta bajo un prefijo exento no tiene autorización propia evidente, **no la arregles**: anótala con `guard: 'SIN GUARDIA PROPIA (revisar)'` y repórtala.
2. Nueva prueba `server/test/permissions-registry.test.js`: descubre todas las rutas montadas cuyo prefijo sea uno de los siete exentos y exige que cada una esté en el registro (falla con la lista de las que falten) y que el registro no tenga entradas obsoletas (rutas que ya no existen).
3. No cambies la lógica de `requirePermission`.

**Aceptación:** registro completo y verificado por la prueba; prueba verde; si se añade una ruta falsa de prueba bajo `/api/platform/` sin registrar, la prueba falla (compruébalo temporalmente y revierte); suite completa verde.

---

## MT-5 — Auditoría de plataforma completa y avisos de acciones críticas

**Contexto:** `platform_audit` ya se alimenta con `audit(req, …)` (`server/src/routes/auth.js:72`). La purga de empresas audita dentro de `purgeCompany` (`server/src/legal.js`) y **actualiza** filas de `platform_audit` (pone `actor_user_id`/`target_company_id` en NULL): por eso **NO crees triggers ni restrinjas UPDATE/DELETE sobre esa tabla**.

**Cambios:**
1. Auditar también las lecturas sensibles del panel: exportación `GET /api/platform/companies.csv` y el detalle de empresa (`GET /api/platform/companies/:id`) → `audit(req, 'platform.companies.exported')` y `audit(req, 'platform.company.viewed', companyId)`. No audites listados paginados generales.
2. Aviso por correo a **todos** los correos de `PLATFORM_ADMIN_EMAILS` (excepto, opcionalmente, ninguno: se avisa a todos, incluido quien actúa) cuando ocurra: purga de empresa (`/companies/:id/purge`), creación y descarga de respaldos (`server/src/routes/backups.js`). Usa `sendPlatformMail` de `server/src/mailer.js` sin esperar y sin romper la petición si falla (patrón `.catch(() => {})` ya usado en el proyecto). Asunto y texto breves en español; **sin datos personales, sin rutas de archivo ni tokens** (solo acción, fecha/hora y el correo del actor). Crea una función `notifyPlatformAdmins(action, req, detail)` en un lugar razonable (`server/src/routes/auth.js` junto a `audit` o `mailer.js`).
3. Prueba de cobertura `server/test/platform-audit-coverage.test.js`: descubre las rutas de **escritura** montadas bajo `/api/platform` (POST/PUT/DELETE/PATCH, incluidas las de reseñas y respaldos) y exige que cada una tenga una acción de auditoría asociada en un mapa explícito de la prueba (ruta → acción esperada); falla si aparece una ruta de escritura no mapeada. Además, para al menos purga, suscripción, plan, respaldo (crear/descargar) y exportación: ejecuta la acción con datos sintéticos y comprueba que se insertó la fila de `platform_audit` correcta y que se llamó al transporte de correo de prueba (`setPlatformMailTransportForTests`) con destinatarios de la lista y sin tokens ni rutas.

**Aceptación:** pruebas verdes; suite completa verde; sin triggers; sin cambios de esquema; las pruebas existentes de plataforma/backups/legal-purge siguen verdes.

---

## MT-6 — Enlaces públicos de documentos: caducidad, límite de tasa y cabeceras

**Archivo:** `server/src/routes/delivery.js` (`shareToken`, `publicDocs`, `sendPdf`; la columna `share_token` se añade en la línea ~15 con `addColumn`).

**Cambios:**
1. **Esquema (único autorizado):** `addColumn('sales_docs', 'share_token_expires_at', 'TEXT')` junto a la de `share_token`.
2. **Caducidad:** al compartir (`shareToken`), si no hay token se crea con vencimiento `ahora + SHARE_LINK_DAYS` (variable de entorno, por defecto 90 días, acepta entero > 0; valor inválido → 90). Si hay token vigente (sin vencimiento o con vencimiento futuro) se **conserva el mismo token y se renueva el vencimiento**; si hay token vencido se **rota** (nuevo token). **Tokens existentes con vencimiento NULL siguen siendo válidos** (compatibilidad; documéntalo en un comentario).
3. **Ruta pública** `GET /api/public/docs/:token`: si `share_token_expires_at` no es nulo y ya pasó → 404 con el mismo mensaje de enlace inválido. Misma respuesta que un token inexistente (no revelar que existió).
4. **Límite de tasa propio** para esa ruta: 60 solicitudes por minuto por IP (`req.ip`), 429 con `Retry-After`; mapa con limpieza periódica como los demás limitadores del proyecto (no lo compartas con el límite global).
5. **Cabeceras** de la respuesta pública: `X-Robots-Tag: noindex, nofollow` y `Referrer-Policy: no-referrer` (junto a `Cache-Control: private, no-store` ya existente).
6. La ruta POS `/api/pos/sales/:id/share` usa `shareSalesDocHandler`; asegúrate de que hereda el comportamiento.

**Pruebas** (en `server/test/` nuevo `public-share-link.test.js`, datos sintéticos): token nuevo vence a los 90 días (verifica la columna); token vencido → 404 igual que inexistente; re-compartir con token vigente conserva token y renueva; con token vencido rota; token legado (NULL) sigue funcionando; 61.ª solicitud en un minuto → 429 y otra IP no se ve afectada; cabeceras presentes; el test existente `enlace público…` de `tenant-adversarial.test.js` sigue verde.

**Aceptación:** pruebas verdes; suite completa verde; `DELETE …/share` sigue revocando.

---

## MT-7 — Guardia automática de SQL sin filtro de empresa (sin refactor)

**Objetivo:** que una consulta nueva sobre una tabla con `company_id` sin filtro rompa la integración continua. **No refactorices el SQL existente.**

**Cambios:**
1. Prueba `server/test/tenant-sql-guard.test.js` basada en la lógica de referencia `docs/instrucciones-codex/ref/sqlscan.mjs` (extrae literales SQL de `server/src/**/*.js`, detecta tablas con `company_id` en una base temporal creada importando `../src/db.js` con `DB_PATH` temporal, y marca las sentencias `SELECT/UPDATE/DELETE` que tocan esas tablas sin `company_id`/`cid` en el texto, ignorando `INSERT`).
2. Archivo `server/test/tenant-sql-allowlist.json` con las sentencias **actuales** (clave estable: archivo + SQL normalizado, **sin números de línea** para que no se rompa al editar el código). Cada entrada lleva `reason` (categorías: `'ayudante interno con id ya validado'`, `'consulta hija tras comprobar el padre'`, `'plataforma/seguridad'`, `'migración de arranque'`) — pon la categoría **solo si la puedes justificar leyendo el código; en otro caso `'pendiente de clasificar'`** (no inventes). Hoy hay ~200.
3. La prueba falla si aparece una sentencia no incluida en la lista (mensaje: archivo, SQL y cómo añadirla tras revisión) y también si la lista tiene entradas que ya no existen (para que no crezca basura).
4. Documenta en un comentario al inicio de la prueba cómo clasificar una nueva entrada.

**Aceptación:** la prueba pasa con el código actual; al añadir temporalmente `get('SELECT * FROM contacts WHERE id=?', 1)` en una ruta, falla (compruébalo y revierte); suite completa verde; sin cambios en `server/src`.

---

## MT-9 — Caché de cliente limpia al cerrar sesión

**Archivos:** `client/src/lib/api.ts` (y `client/src/lib/auth.tsx` solo si es imprescindible).

**Cambio mínimo:** vaciar `cache` y `pending` cuando el token cambia a `null` (logout, 401, sesión inválida) y cuando se establece un token distinto del actual. Se puede hacer dentro de `setToken` o exportando `clearApiCache()` y llamándola desde `setToken`. **No cambies la clave de caché, los prefijos cacheados ni el comportamiento visual.**

**Aceptación:** `npm --prefix client run build` sin errores ni avisos nuevos; diff de solo unas pocas líneas; sin cambios de estilos. (No hay pruebas de cliente en el repo: no añadas infraestructura de pruebas nueva; Claude verificará en navegador.)

---

## MT-10 — SMTP por empresa: conectar a la IP ya validada (anti-rebinding)

**Archivo:** `server/src/routes/delivery.js` (`validateSmtp`, `transport`).

**Problema:** `validateSmtp` resuelve el DNS y valida, pero nodemailer vuelve a resolver el host al conectar (ventana de DNS rebinding). Solo aplica con `NODE_ENV=production` y sin `ALLOW_PRIVATE_SMTP=1`.

**Cambio:**
1. Crea una función exportada `resolveSmtpTarget(s, { lookup = dns.lookup } = {})` que, en producción (sin `ALLOW_PRIVATE_SMTP`), valida como hoy y devuelve `{ host: <IP pública validada>, servername: <host original> }`; con IP literal devuelve esa IP; fuera de producción o con `ALLOW_PRIVATE_SMTP=1` devuelve `{ host: s.host, servername: undefined }` (comportamiento actual). Conserva la validación de puertos y los mensajes de error actuales.
2. `transport(s)` usa ese resultado: `host: target.host` y `tls: { servername: target.servername }` cuando exista (para que el certificado TLS se valide contra el nombre original). `validateSmtp` sigue exportada y usada en la línea ~206 (guardado de configuración) con el mismo contrato.
3. Pruebas (`server/test/smtp-target.test.js`) inyectando `lookup`: nombre que resuelve a IP pública → devuelve esa IP y el `servername` original; resuelve a privada/loopback/link-local/IPv6 ULA o mezcla pública+privada → `HttpError` 400; IP literal pública pasa, privada falla; fuera de producción devuelve el host original; `ALLOW_PRIVATE_SMTP=1` también. Restaura `process.env` en cada prueba.

**Aceptación:** pruebas verdes; los tests existentes de correo (`team.test.js`, `reminders.test.js`, `payment-reminders.test.js`, `staging.test.js`) siguen verdes; suite completa verde.

---

## Entrega
1. Tras cada punto: `cd server && npm test` (debe quedar en verde, sin `todo` nuevos) y, al final, `npm --prefix client run build`.
2. Informe **exacto** final: por punto, archivos modificados (`git diff --stat`), totales literales de `npm test`, lo que no pudiste ejecutar o verificar y por qué, rutas bajo prefijos exentos marcadas `SIN GUARDIA PROPIA` (MT-4) y cualquier decisión que tuviste que tomar. No declares éxito sin haber ejecutado las pruebas.
