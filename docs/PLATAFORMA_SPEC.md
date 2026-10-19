# Plataforma comercial — suscripción, panel de superadministrador y soporte

Decisiones del usuario (15/10/2026): panel con **solo métricas y datos de cuenta** (nunca el contenido contable de un cliente), **tickets de soporte dentro del sistema**, acceso del superadministrador por el mismo login con **2FA obligatorio**. Reglas de planes y precios: `docs/SUSCRIPCION_SPEC.md` (este documento las concreta en tablas y rutas).

Tres entregas. **P1** y **P2** son independientes y se hacen en paralelo; **P3** va después y usa las tablas de ambas.

## Reglas transversales

- Respuestas y mensajes en español. Diseño siempre blanco/claro, tokens de `client/src/styles.css`, sin estilos en línea nuevos, etiquetas accesibles.
- Toda ruta nueva queda dentro de la prueba `server/test/tenant-sweep.test.js` (se descubre sola); **no debe filtrar datos entre empresas** y debe superar `npm test` completo.
- Rutas de plataforma bajo `/api/platform/*`. `requirePermission` es lista blanca: documentar la exención de `/api/platform` (protegida por `requirePlatformAdmin`) y de `/api/support` y `/api/subscription` (protegidas por empresa).
- **Privacidad:** ninguna ruta de `/api/platform` devuelve facturas, contactos, asientos ni productos de un cliente. Solo agregados (conteos, totales de consumo), datos de cuenta (empresa, RNC, correo, usuarios, plan, fechas) y los tickets de soporte (el cliente los escribe para soporte). Una prueba lo comprueba recorriendo las respuestas en busca de marcadores de datos de negocio.

## P1 · Suscripción (núcleo, por empresa)

**Tablas** (migración en `server/src/db.js`):
- `plans (id, code, name, max_invoices, max_amount, price_usd, sort_order, active)`; `max_amount` en RD$; plan Personalizado con `max_invoices`/`max_amount` NULL y `price_usd` NULL. Sembrar: `free` 100 / 500000 / 0; `basic` 1000 / 3000000 / 25; `pro` 2000 / 7000000 / 100; `advanced` NULL facturas (solo monto) / 12000000 / 300; `custom` sin topes. Editables sin desplegar (por el panel en P3).
- `subscriptions (id, company_id UNIQUE, plan_id, status, cycle_anchor_day, cycle_anchor_date, paid_until, grace_until, exceeded_at, notes, updated_at)`. `plan_id` = plan **contratado** (por defecto `free`). `cycle_anchor_date` = fecha de registro de la empresa (la de `companies.created_at`). Crear la suscripción para empresas nuevas (en el registro) y migrar las existentes (plan `free`).
- `usage_cycles (id, company_id, start_date, end_date, invoices, amount, closed_at)` para el historial; el ciclo **vigente se calcula en vivo** por consulta (sin contadores que se desincronicen) y se **cierra y archiva** automáticamente al terminar (programador horario, patrón de `backup.js`/recordatorios).

**Ciclo y consumo** (`server/src/subscription.js`): ciclo mensual anclado a `cycle_anchor_date` (día de registro; si el mes no tiene ese día, usar el último día del mes; probar anclas 29/30/31). Consumo del ciclo = facturas de venta (`doc_type='invoice'`) y tickets del POS emitidos (no borradores; **las anuladas cuentan**; no cuentan cotizaciones, conduces, órdenes ni notas) por **fecha de creación del documento** (para que no se pueda esquivar el límite con fecha atrasada; si la tabla no tiene `created_at`, añadirlo con migración y rellenar con `date`), y **monto** = suma de `total` en RD$ de esos documentos.

**Plan requerido y estados:** plan requerido = el plan activo más pequeño cuyos topes cubren **a la vez** facturas y monto (se aplica el tope que se alcance primero). Estados de la suscripción: `active`; `warning` (consumo ≥ 80 % de cualquier tope del plan contratado); `exceeded` (consumo supera el plan contratado: se fija `exceeded_at` y `grace_until = exceeded_at + 7 días`); `readonly` (pasó la gracia sin regularizar, o `canceled`); `suspended` (lo fija el superadministrador). Regularizar = el superadministrador sube el plan contratado y/o registra pago (P3), o el consumo vuelve a caber (nuevo ciclo). Si el requerido es **Personalizado**, el estado indica «contactar a la empresa». Cálculo en una función pura `evaluateSubscription(...)` con pruebas exhaustivas de umbrales.

**Aplicación:** middleware `requireActiveSubscription` después de `requirePermission`: en `readonly`/`suspended` rechaza POST/PUT/PATCH/DELETE con 403 `{error, code:'subscription_readonly'}` y mensaje claro, **excepto** `/auth/*`, `/subscription/*`, `/support/*` y lecturas (GET). **Nunca borra datos.** Reactivación inmediata al regularizar.

**API (empresa):** `GET /api/subscription` → `{plan, status, cycle:{start,end}, usage:{invoices, amount}, limits:{max_invoices,max_amount}, percent:{invoices,amount}, required_plan, grace_until, next_cycle_start, price_usd, message}`; `GET /api/subscription/history` (ciclos archivados). `GET /api/subscription/plans` (planes públicos para mostrar la tabla).

**UI:** pantalla **Mi plan** (Configuración → Mi plan o `/plan`): plan actual, barras de consumo (facturas y monto), fecha de reinicio, estado con color, tabla de planes y botón «Contactar a ventas» (abre un ticket de soporte, P2); banner global en el layout cuando `warning`, `exceeded` (con la fecha de fin de gracia) o `readonly`. En `readonly` los botones de crear quedan deshabilitados con el motivo.

**Pruebas** (`server/test/subscription.test.js`): consumo 99/100/101 facturas y 499 999 / 500 000 / 500 001 RD$; gana el tope alcanzado primero; anuladas cuentan, borradores/cotizaciones/NC no; fecha de creación manda sobre la fecha del documento; anclas de ciclo (día 17, 29, 30, 31, febrero y bisiesto); reinicio y archivo de ciclo; transiciones de estado con reloj simulado (warning → exceeded → readonly tras 7 días); en `readonly` las escrituras dan 403 y las lecturas 200; `/auth` y soporte siguen operativos; aislamiento por empresa.

## P2 · Superadministrador (acceso y 2FA), bitácora de plataforma y soporte

**Rol de plataforma:** `PLATFORM_ADMIN_EMAILS` (ya existe) define quién es superadministrador; helper `isPlatformAdmin(user)`. `requirePlatformAdmin` exige: usuario en la lista **y** 2FA verificada en la sesión. `/auth/me` agrega `platform_admin:boolean` (no revela la lista).

**2FA (TOTP, RFC 6238) sin dependencias nuevas** (HMAC-SHA1 con `crypto`, ventana ±1): tablas `user_mfa (user_id PK, secret_enc, enabled_at, last_used_step)` y `mfa_recovery_codes (id, user_id, code_hash, used_at)`. El secreto se cifra con una clave derivada de `MFA_ENCRYPTION_KEY` (obligatoria en producción; en desarrollo, clave por defecto con aviso). Rutas: `POST /auth/mfa/setup` (devuelve secreto y `otpauth://` URI), `POST /auth/mfa/enable {code}` (activa y devuelve 8 códigos de recuperación **una sola vez**, guardados hasheados), `POST /auth/mfa/verify {code|recovery_code}` (marca `sessions.mfa_verified_at`), `POST /auth/mfa/disable` (exige contraseña + código). Anti-reutilización de pasos TOTP; límite de intentos (5 fallidos → bloqueo 10 min, como el login). **Para superadministradores el login exige el segundo paso**: `login` devuelve `{mfa_required:true, mfa_token}` (token temporal de 5 min, un solo uso, hasheado) y `POST /auth/login/mfa` lo canjea por la sesión; si aún no tiene 2FA configurada, la sesión queda restringida a `/auth/mfa/*` hasta activarla. Cualquier usuario puede activar 2FA voluntariamente. Pantallas: activar 2FA (QR con la URI — generar SVG del QR en el cliente sin dependencias o con `qrcode` solo si ya está en `server/`; si hay que añadir dependencia, **proponerla y justificarla** antes) y paso de código en el login.

**Bitácora de plataforma:** tabla `platform_audit (id, actor_user_id, action, target_company_id, detail JSON, ip, created_at)`; helper `audit(req, action, target, detail)`; se registra login/2FA de superadministrador y toda acción del panel. Inmutable (sin rutas de borrado). `GET /api/platform/audit` (paginado, filtrable).

**Soporte (tickets):** tablas `support_tickets (id, company_id, user_id, subject, category, priority, status 'open'|'in_progress'|'waiting_customer'|'resolved'|'closed', created_at, updated_at, last_message_at)` y `support_messages (id, ticket_id, author_type 'customer'|'platform', author_user_id, body, created_at)`. **Empresa:** `GET/POST /api/support/tickets`, `GET /api/support/tickets/:id`, `POST /api/support/tickets/:id/messages`, `POST /api/support/tickets/:id/close` — solo tickets de su empresa. **Plataforma:** `GET /api/platform/support/tickets` (filtros estado/prioridad/empresa/búsqueda, paginado, contadores por estado), `GET /api/platform/support/tickets/:id`, `POST .../messages` (respuesta de soporte), `PUT .../status`, `PUT .../priority`. Correo de plataforma (`mailer.js`) al cliente en cada respuesta y al superadministrador en cada ticket nuevo (si `PLATFORM_SUPPORT_EMAIL`). Límite de mensajes (20/hora por empresa) y cuerpo ≤ 5 000 caracteres. UI cliente: botón «Ayuda» en el menú de usuario → lista y detalle de tickets, formulario nuevo; sección **Soporte** también accesible aun en solo lectura. UI plataforma: bandeja de tickets con filtros y conversación (la pantalla vive en `/plataforma/soporte`).

**Pruebas** (`server/test/platform-access.test.js`): no superadministrador → 403 en `/api/platform/*`; superadministrador sin 2FA verificada → 403; TOTP correcto/incorrecto/reutilizado/fuera de ventana; códigos de recuperación de un solo uso; login en dos pasos y token temporal vencido; bitácora registra acciones; tickets aislados por empresa (B no ve ni responde tickets de A); plataforma ve todos; límites; **ningún endpoint de plataforma devuelve datos de negocio** (marcadores).

## P3 · Panel de plataforma (después de P1 y P2)

Pantallas bajo `/plataforma/*` (solo superadministrador con 2FA; menú propio, visible únicamente para él):
1. **Resumen:** clientes totales, nuevos por mes (gráfico), activos vs inactivos (sin actividad en 30 días), por plan y estado, ingreso mensual esperado (suma de precios de planes contratados al corriente), clientes en `warning`/`exceeded`/`readonly`, tickets abiertos.
2. **Clientes:** lista paginada y buscable (empresa, RNC, correo, plan, estado, consumo del ciclo, última actividad, registro, correo verificado, usuarios) con exportar CSV.
3. **Ficha del cliente:** datos de cuenta, usuarios (nombre, correo, perfil, activo, último acceso), consumo por ciclo (historial), pagos registrados, tickets, acciones: cambiar plan, suspender/reactivar, extender gracia, **registrar pago manual** (monto USD, fecha, referencia, nota; extiende `paid_until`), nota interna. Todo con bitácora.
4. **Pagos y facturación de plataforma:** tabla `platform_payments (id, company_id, plan_id, amount_usd, paid_at, period_start, period_end, method, reference, note, recorded_by)`; pendientes y vencidos.
5. **Planes:** editar topes y precios de la tabla `plans` (con bitácora).
6. **Respaldos de plataforma:** mover `/api/backups` aquí (solo superadministrador, ver `AISLAMIENTO.md`), conservando la ruta antigua como alias protegido por `PLATFORM_ADMIN_EMAILS`.
7. **Bitácora** y **Soporte** (de P2).

Rutas `/api/platform/*`: `GET /overview`, `GET /companies` (paginado, filtros), `GET /companies/:id`, `PUT /companies/:id/subscription` (plan, estado, gracia, notas), `POST /companies/:id/payments`, `GET /payments`, `GET/PUT /plans`. Pruebas: cifras del resumen exactas con datos sembrados; registrar pago extiende la vigencia y regulariza; suspender/reactivar bloquea y desbloquea escrituras; todo auditado; privacidad (ninguna respuesta con datos de negocio).

## Fuera de alcance

Pasarela de cobro automática, facturación electrónica de la propia suscripción, suplantación de cuentas («entrar como cliente»), SSO, 2FA obligatorio para clientes, migración a PostgreSQL.
