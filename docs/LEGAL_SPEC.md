# Cumplimiento y legalidad — especificación técnica (Lote L1)

Los **textos** están en `server/legal/*.md` (borradores, con marcadores `{{CLAVE}}`) y los **datos de la entidad** en `server/legal/entity.json` (DEVSDESIGN SRL, RNC 132-87806-1; faltan dirección, correos legales, jurisdicción, proveedores, horario/SLA). Todo texto legal requiere **revisión de un abogado dominicano antes de publicarse**; el sistema debe poder funcionar con borradores en desarrollo y **negarse a presentarlos como definitivos**.

Decisiones del usuario (15/10/2026): empresa constituida; alcance solo República Dominicana; al cancelar, **90 días en solo lectura y luego eliminación**.

## 1. Documentos legales públicos

- `server/src/legal.js`: carga `server/legal/*.md` (front matter `slug`, `title`, `version`), sustituye `{{CLAVE}}` con `entity.json` y variables de entorno `LEGAL_<CLAVE>` (el entorno manda), y reporta `missing: [claves sin valor]`. Un valor faltante se deja visible como `[PENDIENTE: CLAVE]`. Un documento es **borrador** si su versión termina en `-borrador` o le faltan claves.
- Rutas públicas (sin sesión, en `routes/public`-estilo, antes de `requireAuth`): `GET /api/public/legal` → `[{slug,title,version,draft,missing}]`; `GET /api/public/legal/:slug` → `{slug,title,version,draft,missing,body}` (Markdown ya sustituido). `slug` validado contra la lista (sin rutas relativas).
- Variable `LEGAL_ENFORCE_FINAL=1` (producción): el registro público y el login se **rechazan** con mensaje claro si algún documento obligatorio (`terminos`, `privacidad`, `tratamiento-datos`) sigue en borrador. Por defecto apagada (desarrollo/pruebas).
- Cliente: páginas públicas `/terminos`, `/privacidad`, `/cookies`, `/tratamiento-datos`, `/uso-aceptable`, `/pagos-reembolsos`, `/sla` fuera del layout autenticado (como `/olvidaste-contrasena`). Mini-renderizador de Markdown propio, **sin dependencias nuevas y sin HTML crudo** (escapar todo; soportar `#`/`##`/`###`, párrafos, listas con `-`, tablas `|`, `**negrita**`, citas `>` y enlaces `[t](url)` solo `http(s)`/rutas internas). Banner visible «Borrador pendiente de revisión legal» cuando `draft`. Diseño blanco, tokens existentes, legible e imprimible (`.no-print`).
- Pie legal reutilizable `LegalFooter` con enlaces a los documentos y «© {{ANIO}} {{ENTIDAD}}. Todos los derechos reservados.», presente en login, registro, pantallas públicas y en el layout autenticado (discreto).

## 2. Aceptación registrada

- Tabla `legal_acceptances (id, user_id, company_id, slug, version, accepted_at, ip, user_agent)`.
- **Registro:** `POST /auth/register` exige `accept_terms: true` (400 si falta) y registra aceptación de `terminos`, `privacidad` y `tratamiento-datos` con su versión vigente. Casilla obligatoria en la pantalla de registro con enlaces (abren en pestaña nueva).
- **Cambio de versión:** `GET /api/legal/status` (autenticado) devuelve `{pending:[{slug,title,version}]}` con los documentos obligatorios cuya versión vigente difiere de la última aceptada por el usuario; `POST /api/legal/accept {slugs:[...]}` registra. `/auth/me` incluye `legal_pending`. El cliente muestra un **modal bloqueante** (con enlaces y casilla) hasta aceptar. **No bloquear en el servidor** (evita dejar fuera a nadie por un fallo); el modal es la barrera. Usuarios existentes: pendientes en su siguiente acceso.
- Exenciones: `/api/legal/*` en `requirePermission` y en el bloqueo de solo lectura.

## 3. Derechos sobre los datos y cierre de cuenta

- **Exportar:** `GET /api/account/export` (solo administrador de la empresa; exige contraseña en cabecera/parámetro seguro o reautenticación equivalente; límite 3/hora): descarga un `.json` con **todos los datos de la empresa** (todas las tablas con `company_id`, más tablas hijas por sus ids; **nunca** `password_hash`, tokens, secretos 2FA, hashes de sesión ni datos de otras empresas), con metadatos (fecha, versión del esquema). Excluido del barrido de aislamiento solo en lo estrictamente necesario; probado con dos empresas.
- **Cerrar cuenta:** `POST /api/account/close {password, confirm:'CERRAR MI CUENTA'}` (solo administrador): estado de suscripción `canceled`, `closing_at=now`, `deletion_due_at=now+90 días`; sesiones de usuarios no administradores cerradas; solo lectura inmediata (el bloqueo ya existe) y banner con la fecha límite. `POST /api/account/reopen` (administrador, dentro del plazo) la reactiva. Correo de plataforma al cerrar y a los 30/7/1 días del vencimiento.
- **Eliminación:** `purgeCompany(cid)` (función probada) borra los datos de la empresa y sus usuarios en una transacción, deja una fila mínima en `platform_audit` (empresa, fecha, quién/qué la disparó) y **no** borra la entrada de bitácora. El programador horario solo **lista** las empresas vencidas (`GET /api/platform/pending-deletion`, visible en el panel) y las elimina automáticamente **solo si `AUTO_PURGE=1`**; por defecto requiere confirmación manual del superadministrador (`POST /api/platform/companies/:id/purge` con 2FA verificada + confirmación escrita). Documentar que los respaldos retienen datos hasta su rotación (los textos legales mencionan `DIAS_RESPALDOS`).
- Pantalla **Configuración → Privacidad y datos**: aceptaciones registradas (documento, versión, fecha), botón «Descargar mis datos», «Cerrar cuenta» (con advertencias y confirmación escrita), estado/fecha límite si ya está cerrada.

## 4. Derechos de autor y marca

- Aviso `© {{ANIO}} {{ENTIDAD}}` en: pie de pantallas, pie de los PDF generados (`server/src/pdf.js`, línea discreta «Generado con {{PRODUCTO}}»), plantillas de correo de plataforma y de documentos enviados.
- Archivos `LICENSE` (propietaria, «Todos los derechos reservados») y `NOTICE`/`THIRD_PARTY_LICENSES.md` en la raíz del repositorio con la lista de dependencias y sus licencias (generada con un script reproducible `scripts/licenses.mjs` que lee `package.json`/`node_modules`; sin dependencias nuevas). No contiene asesoría legal; el abogado valida la licencia.

## 5. Pruebas (`server/test/legal.test.js`)

Documentos públicos sin sesión; `slug` malicioso (`../`) rechazado; sustitución de claves y `missing`/`draft`; `LEGAL_ENFORCE_FINAL` bloquea con borradores y permite con finales; registro sin `accept_terms` → 400 y con él registra tres aceptaciones con versión e IP; cambio de versión genera `pending` y `accept` lo limpia; exportación contiene solo datos de la empresa (marcadores de otra empresa ausentes) y excluye secretos; cerrar cuenta exige contraseña y frase; pasa a solo lectura; reabrir dentro del plazo; `purgeCompany` elimina todo rastro de la empresa y deja bitácora, sin tocar a otras; sin `AUTO_PURGE` no se elimina nada; el barrido de aislamiento sigue pasando.

## Fuera de alcance

Redacción definitiva de los textos (la hace el abogado), consentimiento granular de cookies (no se usan cookies de terceros), DPO formal, registro ante autoridades, términos en otros idiomas.
