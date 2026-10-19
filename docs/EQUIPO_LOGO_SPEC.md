# Equipo de la empresa, perfil propio y logo — especificación (Lote U1)

Objetivo: que cada cliente administre su propio equipo de forma segura, cambie su contraseña, y vea **su** logo en el sistema; con vistas pulidas. Diseño siempre blanco/claro con los tokens de `client/src/styles.css`.

## 1. Equipo (Configuración → Usuarios)

Hoy: `POST/PUT /api/users` (`server/src/routes/catalog.js`) con contraseña definida por el administrador, sin política de longitud, sin invitación. Cambiar a:

- **Invitación (por defecto):** el administrador indica nombre, correo y **perfil**; se crea el usuario con contraseña aleatoria inutilizable y estado «invitación pendiente»; se envía correo de plataforma (`sendPlatformMail`, en segundo plano) con un enlace `APP_URL/aceptar-invitacion?token=…` (token aleatorio, **hasheado**, un solo uso, vence a los 7 días; tabla `user_invitations(id, user_id, token_hash, expires_at, used_at, created_at, created_by)`). Al abrirlo, el invitado define su contraseña (política: ≥ 8 caracteres, distinta del correo y del nombre), queda activo y con correo verificado. Si el SMTP de plataforma no está configurado (el correo solo se escribe en consola), la respuesta de la API incluye `invite_url` **solo para el administrador que invita** y la UI ofrece «Copiar enlace».
- **Contraseña manual (opcional):** casilla «Definir contraseña ahora»; mismas reglas de política; el usuario queda activo.
- Acciones por usuario: cambiar perfil/rol, **reenviar invitación**, **restablecer contraseña** (genera enlace de un solo uso como la recuperación existente; cierra las sesiones del usuario), desactivar/reactivar (desactivar cierra sus sesiones). Nunca eliminar usuarios (se desactivan). Se conservan las reglas actuales: no quitar el último administrador ni a uno mismo; el perfil debe pertenecer a la empresa.
- La lista muestra: avatar con iniciales, nombre, correo, perfil, estado (`Activo`, `Invitación pendiente` con fecha de vencimiento, `Inactivo`), último acceso, 2FA (sí/no). Contadores arriba (activos, pendientes). Buscador y filtro por estado.
- Seguridad: todo por `req.cid`; correo único global (409 con mensaje claro); límites de invitaciones (20/hora por empresa); `requireAdmin`; auditar en `platform_audit` **no** (es de la empresa), pero registrar en una tabla simple `company_events(id, company_id, actor_user_id, action, detail JSON, created_at)` las acciones de equipo (invitó, reenvió, reseteó, desactivó, cambió perfil) y mostrarlas en una sección «Actividad del equipo» (últimas 50). Estas tablas entran en el barrido de aislamiento y en la purga/exportación de empresa (`server/src/legal.js` ya descubre tablas por esquema; verifica que lo hagan).
- Preparar (sin imponer todavía) el tope de usuarios por plan: columna `plans.max_users INTEGER NULL` (NULL = sin límite) y mostrar «N de M usuarios» si hay tope.

## 2. Mi perfil

Pantalla `/perfil` (menú de usuario): editar nombre; **cambiar contraseña** (`POST /api/auth/change-password {current_password, new_password}`; política; verifica la actual; límite 5 intentos/10 min; al cambiarla cierra **las demás sesiones** y mantiene la actual); ver/activar 2FA (enlazar a la pantalla existente `/seguridad/2fa`); cerrar todas las demás sesiones.

## 3. Logo de la empresa

- Mover la **carga del logo** a Configuración → Datos de la empresa (tarjeta «Identidad»: vista previa, subir, cambiar, quitar). La pestaña de impresión conserva solo la casilla «Mostrar logo en documentos».
- **Procesar en el cliente antes de subir:** redimensionar con canvas a máx. 512 px de ancho/alto conservando proporción y exportar PNG (WebP si pesa menos y el navegador lo soporta); acepta PNG/JPG/WEBP/SVG de entrada (el SVG se rasteriza con canvas, **nunca** se guarda SVG). Resultado ≤ 150 KB. El servidor valida: `data:image/(png|jpeg|webp);base64,`, tamaño ≤ 200 KB, dimensiones razonables; rechaza SVG y cualquier otra cosa.
- **Dónde se muestra:** (a) barra lateral: en lugar del logo de DevsDesign, el logo de la empresa (`max-height` acorde, alt = nombre de la empresa); si no hay logo, el nombre de la empresa en texto; la marca «DevsDesign ERP» pasa a un pie discreto de la barra lateral («Desarrollado por DevsDesign»); (b) chip de empresa de la barra superior: miniatura del logo en lugar de la inicial; (c) documentos impresos/PDF/correos (ya usan `companies.logo` y `show_logo`: verificar `server/src/pdf.js` y la impresión del cliente con PNG/WEBP). Pantalla de login/registro conserva la marca de DevsDesign.
- **Rendimiento:** `/auth/me` y el login no deben arrastrar el logo completo en cada respuesta si pesa: devolver `company.logo` solo en `GET /api/auth/me` y en el login (ya acotado a ≤ 200 KB por la validación), pero **no** en listados ni en otros payloads; evitar re-render/peticiones por cada cambio de ruta (el layout ya no debe volver a pedir `/auth/me` en cada navegación para esto).
- Migración: logos existentes (data URL grandes o SVG) se mantienen y siguen funcionando; solo los nuevos pasan por la validación estricta. Si un logo existente es SVG, el cliente lo muestra con `<img>` (nunca en línea).

## 4. Vistas (diseño)

- Usuarios: tarjetas de resumen, tabla responsive (`DataTable` si encaja) con acciones en menú, modal «Invitar usuario» claro, estados con `badge`, vacío/cargando/error, accesible (etiquetas, foco, `aria`).
- Datos de la empresa: formulario ordenado en tarjetas («Identidad», «Datos fiscales», «Contacto»), vista previa en vivo de cómo se verá el logo (barra lateral y encabezado de factura).
- Mi perfil: tarjetas «Datos», «Contraseña», «Seguridad».
- Sin desborde horizontal a 375 px; llaves CSS balanceadas (`server/test/css-balance.test.js`); sin estilos en línea nuevos; textos en español.

## 5. Pruebas

`server/test/team.test.js`: invitar crea usuario pendiente y token hasheado; aceptar define contraseña con política; token vencido/usado rechazado; `invite_url` solo en respuesta del administrador; no-administrador 403; correo duplicado 409; no quitar el último administrador; desactivar cierra sesiones; restablecer cierra sesiones y vale una vez; cambio de contraseña verifica la actual y cierra las demás sesiones; aislamiento (una empresa no ve ni invita a usuarios de otra; el barrido sigue pasando); logo: acepta PNG/JPEG/WEBP válidos, rechaza SVG, otros tipos, > 200 KB y datos corruptos; el logo se devuelve en `/auth/me` y no en otros listados. Existentes (47) siguen pasando; `cd client && npx tsc -b` limpio.

## Fuera de alcance

Envío de contraseñas por correo, SSO, límites de usuarios por plan (solo la columna), roles personalizados nuevos (los perfiles ya existen).
