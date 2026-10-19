# Seguridad para publicación comercial — especificación (Lote 5e ampliado)

Objetivo: dejar el sistema apto para abrirse al público en un VPS. Dos encargos independientes:
**S1 · Cuentas y endurecimiento** (`server/src/routes/auth.js` y archivos nuevos) y **S2 · Aislamiento entre empresas** (auditoría + correcciones + pruebas).

## Hallazgos del estado actual (15/10/2026)

- `POST /auth/register` es público: sin verificación de correo, **sin límite de intentos**, contraseña mínima de 6 y el parámetro `demo` siembra datos de ejemplo a cualquiera.
- No existe recuperación de contraseña. El SMTP es **por empresa** (`delivery.js mailSettings(cid)`); no hay un SMTP de **plataforma** para correos del sistema.
- Límite de login por IP usa `req.ip`: detrás de un proxy inverso (nginx/Caddy en el VPS) **todas las peticiones parecerían venir de una sola IP** → un atacante bloquearía a todos, o el límite no serviría. Falta `trust proxy` configurable.
- `app.use(cors())` abierto a cualquier origen; sin cabeceras de seguridad (HSTS, nosniff, frame-options, CSP básica); sin límite global de peticiones.
- Tokens de sesión guardados en claro en `sessions.token`.
- Rutas públicas (`/api/public/*`, `/api/public/ecf/:rnc`) deben revisarse para fuga entre empresas.

## S1 · Cuentas y endurecimiento

1. **SMTP de plataforma** por variables de entorno (`PLATFORM_SMTP_HOST/PORT/USER/PASS/FROM`, `APP_URL`). Módulo `server/src/mailer.js` con `sendPlatformMail`; si no está configurado, los correos se **escriben en la consola del servidor** (modo desarrollo) y las pruebas lo capturan.
2. **Recuperación de contraseña:** `POST /auth/forgot-password {email}` responde **siempre igual** (200, sin revelar si el correo existe); si existe, crea un token aleatorio (32 bytes), guarda **solo su hash (SHA-256)** en `password_resets (id, user_id, token_hash, expires_at, used_at, created_at)`, vence en **1 hora**, de un solo uso, y envía el enlace `APP_URL/restablecer?token=...`. `POST /auth/reset-password {token, password}` valida, cambia la contraseña, marca el token usado, **cierra todas las sesiones del usuario** y limpia los fallos de login. Límite: máx. 3 solicitudes/hora por correo y 10/hora por IP. Pantallas «¿Olvidaste tu contraseña?» y «Restablecer» en el cliente (diseño blanco, tokens existentes).
3. **Verificación de correo:** al registrarse se envía enlace (`/auth/verify-email`), token hasheado, vence en 48 h; `users.email_verified_at`. Variable `REQUIRE_EMAIL_VERIFICATION=1` (VPS) impide iniciar sesión sin verificar (mensaje claro + reenvío limitado); por defecto **apagada** (desarrollo/pruebas). Usuarios existentes quedan verificados por migración. Banner en el cliente si falta verificar.
4. **Registro endurecido:** contraseña **mínimo 8** y no igual al correo/nombre (aplica a registro y reseteo); límite 5 registros/hora por IP; el parámetro `demo` solo se acepta si `ALLOW_DEMO_REGISTER=1`; campo trampa (honeypot) opcional; normalizar correo.
5. **Proxy y cabeceras:** `TRUST_PROXY` (número de saltos o `loopback`; por defecto sin proxy) aplicado con `app.set('trust proxy', ...)`; cabeceras de seguridad propias (sin dependencias nuevas si es posible): `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Strict-Transport-Security` solo si `NODE_ENV=production` y la petición llegó por HTTPS, `Permissions-Policy`; CORS restringido a `ALLOWED_ORIGINS` (lista; por defecto mismo origen); límite global de peticiones por IP (generoso, p. ej. 600/min) y más estricto para `/auth/*`.
6. **Sesiones:** guardar el token **hasheado** (SHA-256) con migración que invalide/convierta las sesiones activas; listar y cerrar sesiones propias (`GET/DELETE /auth/sessions`) es opcional.
7. **Pruebas** (`server/test/auth-public.test.js`): respuesta idéntica para correo existente/inexistente; token de un solo uso y vencido rechazado; reseteo cierra sesiones previas; límites 429; contraseña débil rechazada; verificación obligatoria cuando la variable está activa; `demo` ignorado sin variable; `trust proxy` toma la IP de `X-Forwarded-For` solo si está configurado; cabeceras presentes; CORS rechaza origen no listado.

## S2 · Aislamiento entre empresas (multi-tenant)

1. **Auditoría sistemática:** para **cada** ruta con identificador (`:id`, `contact_id`, `account_id`, `warehouse_id`, etc.) y para cada consulta SQL de `server/src/routes/*.js`, `ledger.js`, `pdf.js`, `backup.js`, comprobar que filtra por `company_id` **también al leer/modificar/borrar por id** y al validar claves foráneas enviadas por el cliente (p. ej. crear una factura con el `contact_id`, `item_id`, `warehouse_id` o `account_id` de **otra** empresa debe fallar con 400/404). Cubrir rutas públicas (`/api/public/*`, enlaces de documentos, receptor e-CF por RNC) y descargas (PDF, CSV, respaldos).
2. **Corregir** cada fuga encontrada con el cambio mínimo y legible.
3. **Prueba automática de aislamiento** (`server/test/tenant-isolation.test.js`): sembrar dos empresas con datos en todas las áreas; con el token de la empresa B intentar GET/PUT/DELETE/POST sobre los ids de la empresa A en **todas** las rutas con id y con ids ajenos en el cuerpo; esperar 404/403/400 y **nunca** datos de A. Debe recorrer las rutas **desde el enrutador** (descubrimiento automático) para que una ruta nueva sin protección haga fallar la prueba.
4. **Informe** `docs/auditoria/AISLAMIENTO.md`: tabla ruta → riesgo → estado (corregida / sin fuga / n/a), y fugas halladas con severidad.
5. Revisar también que el límite de SQLite y los respaldos no mezclen empresas (un respaldo es de **toda** la plataforma: solo el superadministrador, no el administrador de una empresa — hoy `/api/backups` está ligado a `settings: write` de cada empresa; **debe pasar a superadministrador**, ver `SUSCRIPCION_SPEC.md`; mientras tanto, proteger con variable `PLATFORM_ADMIN_EMAILS`).

## Fuera de alcance

2FA, SSO, WAF, migración a PostgreSQL, pasarela de pagos.
