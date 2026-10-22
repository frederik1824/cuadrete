# Seguridad multiempresa (multitenant) de CUÁDRATE.cloud

Fecha: 2026-10-21 · Rama: `feature/cuadrate-simple-advanced` · Continúa [AUDITORIA_GENERAL_CUADRATE.md](AUDITORIA_GENERAL_CUADRATE.md) (hallazgo M-2).
Alcance de esta fase: **diagnóstico y pruebas**. No se modificó código funcional, producción ni datos; lo único añadido es el archivo de pruebas `server/test/tenant-adversarial.test.js`.

## 0. Resultado en una página

| Pregunta | Respuesta |
|---|---|
| ¿Pude leer, modificar, borrar o exportar datos de la empresa A autenticado como empresa B? | **No**, en las 4 pruebas dirigidas y las 2 existentes: 161 rutas GET (1.747 peticiones) con ids de A en cada parámetro, ~70 mutaciones con cuerpos válidos y ids de A, exportaciones, PDF/CSV/imagen, filtros y cabeceras manipulados. 0 fugas. |
| ¿Es esto una garantía? | **No.** Es ausencia de hallazgos con las pruebas diseñadas (ver §7, "Qué no se pudo verificar"). La prueba incluye un control positivo y una mutación deliberada que confirman que el detector no es ciego (§6). |
| ¿Hay brechas entre empresas? | **Sí, 3 vías sin sesión o con privilegio indebido**, todas fuera del flujo normal de la API autenticada: receptor e-CF público (MT-1, MT-2) y respaldo global descargable por un administrador de empresa si falta una variable de entorno (MT-3). Están demostradas con pruebas marcadas `todo`. |
| ¿Qué es lo más urgente? | MT-1 y MT-3 antes de abrir al público (cambios pequeños, riesgo bajo). |

## 1. Matriz de riesgos

| ID | Hallazgo | Severidad | Probabilidad | Estado | Evidencia |
|---|---|---|---|---|---|
| MT-1 | El receptor e-CF público entrega token a cualquier certificado autofirmado y permite inyectar e-CF y eventos en una empresa ajena | **Alto** | Media (requiere conocer el RNC de la víctima y que producción no tenga `ECF_TRUSTED_CA_PEM_DIR`) | **Corregido 2026-10-21** (§10) | §3.1 |
| MT-2 | El RNC se declara libremente al registrarse, no es único ni se verifica, y el receptor resuelve la empresa por RNC | **Medio-Alto** | Media | Demostrado (prueba `todo`) | §3.2 |
| MT-3 | Sin `PLATFORM_ADMIN_EMAILS`, cualquier administrador de empresa lista y descarga respaldos de **todas** las empresas | **Medio** (Crítico si la variable falta en un entorno con datos reales) | Baja en producción (la variable es obligatoria); media en staging/pruebas | **Corregido 2026-10-21** (§10) | §3.3 |
| MT-4 | Prefijos que omiten el chequeo de permisos y dependen de autorización propia en cada ruta (fail-open por prefijo) | Medio (diseño) | Baja hoy, crece con cada ruta nueva | Revisado por lectura | §3.4 |
| MT-5 | Superadministrador: un solo factor extra, identidad por correo de entorno y auditoría parcial | Medio | Baja | Revisado por lectura | §3.5 |
| MT-6 | Enlaces públicos de documentos sin caducidad ni límite propio | Bajo | Media (reenvío del enlace) | Revisado y probado funcionalmente | §3.6 |
| MT-7 | Aislamiento solo por convención: 26 tablas sin `company_id` (la mayoría hijas) y 200 sentencias SQL sin filtro directo | Bajo (hoy) / Medio (a futuro) | Baja | Triaje + pruebas dinámicas | §3.7 |
| MT-8 | Operaciones acotadas que responden 200 con un id ajeno (`initial-stock`, `DELETE /recurring/:id`) | Bajo | — | Probado: sin efecto cruzado | §3.8 |
| MT-9 | Sesión en `localStorage` y caché de cliente con el token en la clave | Bajo | Baja | Revisado por lectura | §3.9 |
| MT-10 | SMTP configurable por empresa: validación anti-SSRF vulnerable a rebinding de DNS | Bajo | Baja | Revisado por lectura | §3.10 |

## 2. Cómo se identifica la empresa en cada solicitud (verificado)

- La empresa **nunca viene del cliente**: `req.cid` se asigna una sola vez, en `requireAuth`, desde `users.company_id` del dueño del token (`server/src/routes/auth.js:371`). Ningún endpoint lee `company_id`, `cid` ni cabeceras de empresa del cuerpo, query o headers (búsqueda en todo `server/src`; solo dos filtros opcionales de **superadministrador**, `routes/platform-admin.js:417` y `routes/platform.js:85`).
- Prueba: el cuerpo con `company_id`/`cid` de A enviado por B crea el registro en B (`el cuerpo con company_id/cid de A…`), y los parámetros `?company_id=`, `?cid=`, `?tenant=` y las cabeceras `x-company-id`/`x-tenant-id` no cambian la respuesta (0 marcadores de A).
- No hay cachés de datos en el servidor (solo mapas de límite de tasa). El caché del cliente usa el token como parte de la clave (MT-9).

## 3. Hallazgos con evidencia

### 3.1 MT-1 — Receptor e-CF: token y escritura en cualquier empresa por RNC (Alto)
- **Evidencia:** `server/src/routes/ecf-receiver.js`. La semilla (`/fe/autenticacion/api/semilla`) y su validación (`validarsemilla`, líneas ~83-100) solo exigen que la firma XML sea válida con el certificado que **viene dentro del propio XML** (`verifyXmlSignature`, líneas 28-56; la comprobación de RNC está en la línea 42). La cadena de confianza solo se valida si existe `ECF_TRUSTED_CA_PEM_DIR` (línea 43; si falta, solo avisa por log). La comprobación de que el RNC del certificado coincida solo corre si la semilla trae `RNCEmisor`, y una semilla no lo trae (línea 42: `if (subjectRnc && rnc && …)`).
- **Prueba (demostración):** `BRECHA: el receptor e-CF entrega token a quien firma la semilla con un certificado autofirmado` genera un certificado autofirmado sintético, firma la semilla y obtiene un **token válido para la empresa A** (200 en lugar de 4xx).
- **Con ese token un tercero puede:** (a) `POST /fe/recepcion/api/ecf` e insertar filas en `ecf_received` de A (siempre que A tenga certificado propio para firmar el acuse), y (b) `POST /fe/aprobacioncomercial/api/ecf` e insertar eventos "aprobado/rechazado" en `ecf_events` de facturas emitidas por A (la firma de esos documentos se verifica con el mismo mecanismo, así que un certificado autofirmado también pasa).
- **Alcance:** es escritura/inyección de datos cruzada; no se encontró lectura de datos de A por esta vía. La API es beta (ver notas del proyecto), pero ya está en la ruta pública.
- **Causa:** confianza en el certificado embebido y en el RNC de la URL.
- **Solución:** (1) en producción exigir `ECF_TRUSTED_CA_PEM_DIR` (hacerlo requisito de arranque); (2) exigir que el RNC del certificado coincida con el RNC de la empresa receptora para emitir token; (3) límite de tasa específico y tamaño máximo por ruta; (4) alertas cuando se rechacen firmas.
- **Riesgo de aplicar:** medio. Si la CA de DGII no está bien cargada, se rechazarían emisores legítimos; probar contra el ambiente de certificación de DGII antes de producción.

### 3.2 MT-2 — RNC no único ni verificado (Medio-Alto)
- **Evidencia:** `routes/auth.js` (`register`) acepta `rnc` libre; `companies` no tiene índice único; `companyOf` en `ecf-receiver.js` resuelve la empresa filtrando todas las que tienen ese RNC y elige "la que tiene certificado, si no la primera" (`companyOf`, líneas 63-69).
- **Prueba:** `BRECHA: el registro acepta el RNC de una empresa existente` registra una empresa "impostora" con el RNC de A y obtiene 201.
- **Consecuencia:** quien registre primero el RNC de una víctima puede quedar como destinatario del receptor hasta que la víctima suba su certificado; combinado con MT-1, también es el punto de entrada del ataque. No encontré un efecto sobre las demás rutas autenticadas (no usan el RNC para resolver tenant).
- **Solución:** unicidad del RNC normalizado (con índice parcial), verificación de propiedad antes de habilitar el receptor (p. ej. certificado cuyo RNC coincida) y respuesta explícita si el RNC ya existe.
- **Riesgo de aplicar:** medio: puede chocar con datos existentes (RNC repetidos en demos/pruebas) y con empresas que cambian de razón social.

### 3.3 MT-3 — Respaldos globales descargables por administradores de empresa si falta una variable (Medio)
- **Evidencia:** `server/src/routes/backups.js:12-21`. `/api/backups` exige `requireAdmin` (administrador **de empresa**) y aplica la lista `PLATFORM_ADMIN_EMAILS` **solo si está configurada**; si no, "conserva el comportamiento de desarrollo" y permite listar, crear y descargar el archivo completo, que contiene todas las empresas. El test existente `tenant-isolation.test.js` incluso confirma ese comportamiento (`devBackup` = 200).
- **Prueba:** `BRECHA: sin PLATFORM_ADMIN_EMAILS un administrador de empresa lista respaldos de TODAS las empresas` (200 en lugar de 403). La variante con la variable configurada sí se rechaza (probado, 403).
- **Mitigante real:** `assertProductionConfiguration` exige `PLATFORM_ADMIN_EMAILS` con `NODE_ENV=production`; por eso en producción correctamente configurada no es explotable. Sigue siendo un fallo cerrado solo por convención: staging, copias de demostración o un `NODE_ENV` mal puesto exponen todo.
- **Duplicación:** existe además `/api/platform/backups` con `requirePlatformAdmin` (2FA) y auditoría; la ruta antigua no audita descargas ni crea registro `platform_audit`.
- **Solución:** eliminar la ruta antigua o protegerla con `requirePlatformAdmin`; que falle cerrado (403) cuando no haya lista; auditar descargas.
- **Riesgo de aplicar:** bajo (verificar si el cliente actual usa `/api/backups`).

### 3.4 MT-4 — Permisos con exenciones por prefijo (Medio, diseño)
- **Evidencia:** `server/src/permissions.js` (`requirePermission`): `/api/legal`, `/api/account`, `/api/tours`, `/api/notifications`, `/api/platform`, `/api/support` y `/api/subscription` se saltan el mapa de permisos y dependen de que cada ruta se autorice sola. Verificado hoy: `account/*` usa `companyAdmin()` y exige contraseña para exportar/borrar; `platform/*` tiene `router.use(requirePlatformAdmin)` a nivel de router (cierra también rutas inexistentes); `support/*` filtra por `req.cid` (probado: B no ve, lee, responde ni cierra tickets de A). El administrador de empresa (`role=admin`) omite el mapa por diseño.
- **Consecuencia:** un endpoint nuevo bajo uno de esos prefijos nace **sin** control de permisos.
- **Solución:** lista cerrada de rutas exentas (en vez de prefijos) y prueba que las enumere.
- **Riesgo de aplicar:** bajo.

### 3.5 MT-5 — Superadministrador (Medio)
- **Evidencia:** `isPlatformAdmin` compara el correo con `PLATFORM_ADMIN_EMAILS` (`routes/auth.js:20-21`); `requireAuth` impone 2FA a esas cuentas (`:374-375`); no pueden registrarse por la vía pública (`:183`). El panel puede purgar empresas, cambiar suscripciones y descargar respaldos (`platform-admin.js`, `backups.js`). Auditoría: `platform_audit` con 6 llamadas `audit(req…)` en 7 rutas de escritura de `platform-admin.js`, 3 en `platform.js`, 1 en reseñas y 1 en respaldos; **no verifiqué ruta por ruta** que cada lectura/escritura sensible quede registrada, ni que los registros sean inalterables.
- **Prueba:** un administrador de empresa recibe 403 en `GET /platform/{companies,summary,support/tickets,audit,backups,plans,reviews}`, en la ruta antigua de respaldos y en `POST /platform/companies/:id/purge`.
- **Riesgo:** una cuenta comprometida da acceso total (por diseño). **Solución:** segundo superadministrador de respaldo, notificación en cada acción destructiva, registro de auditoría append-only y revisión periódica; considerar acceso de soporte "con consentimiento" por empresa y por tiempo limitado.

### 3.6 MT-6 — Enlaces públicos de documentos (Bajo)
- **Evidencia:** `routes/delivery.js:69-77`. Token de 18 bytes aleatorios (144 bits), índice único; `GET /api/public/docs/:token(.pdf)` entrega el PDF sin sesión; el token **no caduca** y solo se revoca manualmente (`DELETE …/share`). Probado: tokens inválidos, truncados, rutas `../` y ids numéricos devuelven 404; el token de A solo entrega el documento de A.
- **Consecuencia:** un enlace reenviado o filtrado sigue válido indefinidamente y el PDF contiene datos fiscales del cliente.
- **Solución:** caducidad configurable (p. ej. 30-90 días), `noindex`, y límite de tasa propio para `/api/public/docs`.

### 3.7 MT-7 — Aislamiento por convención (Bajo hoy)
- **Evidencia:** 26 tablas sin `company_id` (hijas como `sales_doc_lines`, `journal_lines`, `payment_allocations`); un análisis estático de las sentencias SQL (`server/src`, 200 sentencias sin filtro directo de empresa en 22 archivos) las agrupa así: (a) ayudantes internos que reciben un id ya validado (`recalcSalesDoc`, `loadDoc`, `ledger.js`), (b) consultas hijas tras comprobar el padre, (c) tablas de plataforma/seguridad (`users`, `reviews`, `platform_*`), (d) migraciones de `db.js`. **No clasifiqué manualmente las 200 una por una**; las rutas que reciben ids del cliente se probaron dinámicamente (§5) y ninguna filtró ni mutó datos de A.
- **Riesgo futuro:** SQLite no tiene seguridad por filas; una consulta nueva sin filtro es una fuga inmediata.
- **Solución:** envoltorio `scoped(cid)` o regla de revisión que rechace SQL sobre tablas con `company_id` sin filtro; mantener `tenant-adversarial` y `tenant-sweep` en CI; a largo plazo base por empresa o PostgreSQL con RLS.

### 3.8 MT-8 — Operaciones acotadas sin 404 (Bajo)
- `POST /items/:id/initial-stock` con un ítem ajeno responde 200 con cuerpo vacío (`catalog.js:314-327`): `addMovement` no encuentra el ítem y no escribe. `DELETE /recurring/:id` responde `{ok:true}` aunque no exista (`recurring.js`).
- **Probado:** A queda intacta y B no recibe asientos vacíos. **Solución:** devolver 404 cuando el recurso no pertenece a la empresa (consistencia y mejor detección de abuso).

### 3.9 MT-9 — Sesión y caché de cliente (Bajo)
- Token en `localStorage` (`client/src/lib/api.ts:4-7`; robable por XSS; CSP restrictiva mitiga, ver auditoría general M-5). El caché de 60 s usa `${token}:${ruta}` como clave, de modo que dos sesiones no se mezclan; **no se vacía al cerrar sesión** (solo en mutaciones) y conserva el token en memoria hasta recargar la página. **Solución:** `cache.clear()` en logout.

### 3.10 MT-10 — SMTP por empresa (Bajo)
- `delivery.js` (`validateSmtp`) resuelve el DNS y rechaza IP privadas, pero la conexión posterior la resuelve nodemailer de nuevo (ventana de rebinding). Solo aplica con `NODE_ENV=production`. **Solución:** conectar a la IP ya validada o restringir a una lista de proveedores.

## 4. Autenticación, sesiones, permisos y revocación (verificado con pruebas)

| Comprobación | Resultado |
|---|---|
| Cambiar rol a cajero retira acceso a Contactos en la **siguiente** petición | ✅ |
| Asignar un perfil, luego revocar el permiso del perfil | ✅ inmediato (403) |
| Desactivar usuario: token existente → 401 y login → 401 | ✅ |
| Logout invalida el token | ✅ |
| Sesión vencida → 401 | ✅ (la expiración se evalúa por petición, `auth.js:363-366`) |
| Cambio de contraseña cierra las demás sesiones | ✅ |
| Restablecer contraseña con enlace cierra todas las sesiones | ✅ (por lectura, `auth.js:451-453`; cubierto además por `team.test.js`) |
| Token inventado o vacío | ✅ 401 |
| Un usuario de B no puede asignar perfiles/usuarios de A | ✅ (`PUT /users/:id` filtra por empresa; `profile_id` ajeno → 400) |
| Reiniciar la contraseña de un usuario por el administrador no cierra sus sesiones hasta que use el enlace | Observado, aceptable |
| Cierre de empresa elimina sesiones de no administradores | Observado (`legal.js:181`) |

## 5. Cobertura de pruebas

Existentes: `tenant-isolation.test.js` (inventario fijo de 142 rutas con parámetros, accesos por id y claves foráneas) y `tenant-sweep.test.js` (barrido dinámico con marcadores de texto y comprobación de claves foráneas cruzadas). **Limitaciones detectadas en ellas:** (1) las respuestas binarias (PDF, imágenes) no se detectaban porque el arnés ignoraba `write()` y no revisaba `Content-Type`; (2) las mutaciones usaban un cuerpo genérico que suele fallar en validación antes de llegar al control de propiedad; (3) excluían `/auth`, `/public` y `/backups`; (4) no probaban sesiones, trabajos programados ni exportaciones.

Nuevas, en `server/test/tenant-adversarial.test.js` (13 pruebas verdes + 2 `todo` que documentan las brechas pendientes MT-2 y MT-8; MT-1 y MT-3 pasaron a pruebas normales tras corregirse):

| Prueba | Qué demuestra |
|---|---|
| Preparación | Dos empresas; **cada texto de A lleva el marcador `ZZA-<tabla>-<id>`** y A recibe filas adicionales en varias tablas |
| Lecturas | B llama las 161 rutas GET (1.747 peticiones, con ids de A en cada parámetro) y los listados con `company_id/cid/tenant` y cabeceras falsas: 0 marcadores en cuerpo o cabeceras, y **ningún archivo (PDF/CSV/XML/imagen) entregado con ids de A**. Incluye control positivo |
| Exportación | La exportación de la empresa de A contiene lo suyo, la de B no contiene nada de A (ni al revés), sin hashes/tokens/certificados; sin contraseña o sin rol administrador se rechaza |
| Cuerpo con `company_id` | Lo creado por B queda en B |
| Mutaciones | ~70 llamadas de B con ids de A y cuerpos válidos (contactos, ítems, impuestos, almacenes, numeraciones, bancos, facturas, compras, pagos, anticipos, devoluciones, e-CF, usuarios, perfiles, recurrentes, POS, contabilidad) y creaciones de B con claves foráneas de A (plantilla, almacén, lista de precios, centro de costo, ítem, impuesto, factura relacionada, cuenta bancaria): todas 4xx, A intacta (suma de verificación por tabla) y ninguna fila de B apunta a A |
| Sesiones | Revocación inmediata de rol/perfil/usuario, logout, vencimiento y cambio de contraseña |
| Plataforma y soporte | Un admin de empresa recibe 403 en plataforma y respaldos (con variable configurada); los tickets de A no son visibles ni manipulables por B |
| Enlace público | Solo el token correcto entrega el PDF; los demás 404 |
| Trabajos programados | `runDue` genera solo dentro de la empresa dueña y rechaza una fila manipulada con ids de A (queda `last_error`) |
| Respaldos (MT-3) | 403 sin lista, a administradores de empresa y sin 2FA; 200 al superadministrador con 2FA y auditoría registrada (era `todo`) |
| Receptor e-CF (MT-1) | Producción sin CA → 503; con CA: autofirmado y sin RNC rechazados, token atado al RNC, suplantación y firma ajena rechazadas (era `todo`) |
| `todo` ×2 | MT-2 y MT-8: fallan hoy a propósito; pasarán a verde cuando se corrijan |

Comandos: `cd server && node --test test/tenant-adversarial.test.js` y `npm test` (125 pruebas: 123 verdes, 2 `todo`, 0 fallos).

## 6. Validación de las propias pruebas

- **Control positivo:** las mismas rutas consultadas como A devuelven los marcadores (≥ 10 listados y la exportación de A), así que un resultado verde no es ceguera del detector.
- **Mutación deliberada:** quité temporalmente el filtro de empresa de la carga de PDF (`delivery.js`, `salesDoc`) y la suite falló con 51 fugas detectadas y 2 pruebas más rotas; restauré el archivo (`git diff` vacío).

## 7. Qué no se pudo verificar (no debe leerse como seguro)

- **Revisión exhaustiva del SQL:** las 200 sentencias sin filtro directo no se auditaron una a una; se confía en las pruebas dinámicas, que cubren las rutas que reciben ids, no necesariamente todas las combinaciones de filtros ni los cuerpos de cada módulo.
- **Rutas con flujos profundos:** POS (turnos reales, ventas retenidas), importador (lotes con datos reales), asistente e-CF, activos fijos, ledger y reportes se probaron con ids ajenos y cuerpos genéricos o curados, no con flujos completos de extremo a extremo.
- **Superadministrador:** se probó que un administrador de empresa no entra; no se probó el comportamiento del superadministrador real (ni si sus acciones quedan todas auditadas).
- **Producción:** no se revisó la configuración real (`PLATFORM_ADMIN_EMAILS`, `ECF_TRUSTED_CA_PEM_DIR`, `TRUST_PROXY`); no se hizo ninguna prueba contra servidores reales ni con tráfico de red (todo en proceso, sobre una base temporal).
- **Cliente:** solo se revisó el almacenamiento de sesión y el caché; no hay revisión de XSS ni de la interfaz.
- **Trabajos en cola:** no existe cola externa; solo temporizadores en el proceso (recurrentes, recordatorios, respaldos, purga). Se probó `runDue`; los demás se revisaron por lectura (`processReminders` filtra por `cid` y envía solo a contactos de su empresa).
- **Concurrencia:** no se probó aislamiento bajo carga paralela.

## 8. Propuestas de corrección, en orden

| # | Acción | Cubre | Riesgo |
|---|---|---|---|
| 1 | Exigir `ECF_TRUSTED_CA_PEM_DIR` en producción y que el RNC del certificado coincida con la empresa para emitir token | MT-1 | Medio |
| 2 | Eliminar `/api/backups` o protegerla con `requirePlatformAdmin`; fallar cerrado y auditar descargas | MT-3 | Bajo |
| 3 | Unicidad y verificación del RNC al registrar/cambiar | MT-2 | Medio |
| 4 | Lista cerrada de rutas exentas de permisos | MT-4 | Bajo |
| 5 | Caducidad y límite de tasa para enlaces públicos; `cache.clear()` al cerrar sesión; 404 en operaciones acotadas | MT-6, MT-8, MT-9 | Bajo |
| 6 | Envoltorio/regla que obligue el filtro por empresa en SQL; `tenant-adversarial` y `tenant-sweep` en CI | MT-7 | Bajo |
| 7 | Auditoría append-only del superadministrador y segundo respaldo de cuenta | MT-5 | Bajo |
| 8 | A largo plazo: base por empresa o PostgreSQL con seguridad por filas | MT-7 | Alto |

## 9. Pendiente de tu autorización

Todos los hallazgos MT-1 a MT-10 tienen corrección aplicada (§10 a §12); quedan pendientes los puntos operativos y de verificación listados en §12.

## 10. Correcciones aplicadas (2026-10-21, autorizadas)

**Aclaración de diseño para MT-1.** En el flujo de la DGII quien firma la semilla es el **emisor** del e-CF con **su** certificado, de modo que su RNC no puede coincidir con el de la empresa receptora. Por eso no se exigió esa igualdad (rompería la recepción legítima) y se implementó lo equivalente: cadena de confianza obligatoria, certificado con RNC y token atado al RNC del emisor.

**MT-1 — `server/src/routes/ecf-receiver.js`, `server/src/db.js`**
- Modo estricto (producción o CA configurada): el certificado debe encadenar con la CA (`ECF_TRUSTED_CA_PEM_DIR`) **y llevar un RNC**; los autofirmados y los certificados sin RNC ya no obtienen token.
- Producción sin `ECF_TRUSTED_CA_PEM_DIR`: el receptor completo responde 503 (falla cerrado); el resto del ERP sigue arrancando. No se agregó la variable al arranque obligatorio para que una función beta no impida iniciar todo el sistema.
- El token guarda el RNC del certificado (`ecf_receiver_auth.signer_rnc`, columna nueva añadida con `ALTER TABLE` idempotente al iniciar) y un e-CF solo se acepta si su `RNCEmisor` coincide con ese RNC y con el del certificado que lo firma.
- Fuera de producción y sin CA se conserva el modo laxo de desarrollo (con aviso en el log).
- Pruebas: `receptor e-CF en producción…` y `receptor e-CF con CA…` (autofirmado, sin RNC, válido, suplantación y firma con certificado ajeno). Contra el código original ambas fallan.
- **Riesgos y puntos a verificar antes de producción:** (1) el RNC se lee del `serialNumber` o `RNC=` del sujeto del certificado (expresión que ya existía); si los certificados reales de la DGII lo llevan en otro atributo (p. ej. dentro del CN), el modo estricto los rechazaría: hay que probarlo con el ambiente de certificación de la DGII; (2) la aprobación comercial (ACECF) la firma el comprador y ya comparaba el RNC del certificado con `RNCEmisor`; esa comparación no se cambió y puede rechazar aprobaciones legítimas (pendiente de revisar con certificados reales); (3) hay que montar las CA de la DGII en `ECF_TRUSTED_CA_PEM_DIR` (documentado en `deploy/dokploy.env.example`).

**MT-3 — `server/src/routes/backups.js`**
- `/api/backups` y `/api/platform/backups` comparten ahora guardia (`requirePlatformAdmin`: superadministrador con 2FA verificada), manejadores y auditoría. Sin `PLATFORM_ADMIN_EMAILS` nadie entra. Se eliminó el modo de desarrollo abierto.
- Se audita en `platform_audit` listar, crear y descargar (`platform.backup.listed|created|downloaded`).
- Pruebas: `respaldos globales…` (403 sin lista, 403 a un administrador de empresa aunque exista la lista, 403 sin 2FA verificada, 200 al superadministrador con 2FA, auditoría registrada) y se actualizó `tenant-isolation.test.js`, que fijaba el comportamiento antiguo.
- **Efecto visible:** la pestaña Configuración → Respaldos para administradores de empresa seguirá mostrando error 403 (ya ocurría en producción por la lista); conviene ocultarla en el cliente. No se modificó el cliente.

## 11. MT-2 y MT-8 (2026-10-21, implementados por Codex, revisados por Claude)

- **MT-2:** el RNC de empresa es único por comparación normalizada (solo dígitos) al registrarse (`auth.js`) y al editar la empresa (`catalog.js`), con error 409; vacío permitido; sin validar formato; sin índice ni esquema; los duplicados existentes no se tocan. El índice único queda pendiente hasta revisar duplicados en un respaldo real.
- **MT-8:** `POST /items/:id/initial-stock` y `DELETE /recurring/:id` responden 404 con ids ajenos o inexistentes.
- **Revisión:** diff leído archivo por archivo; suite completa 128/128 verdes, 0 `todo`; las 4 pruebas nuevas fallan contra el código original; el cliente compila. No se recibió el informe de rutas adicionales con 200 ante ids ajenos que se pidió a Codex, por lo que **no se sabe si existen otras**.

## 12. MT-4, MT-5, MT-6, MT-7, MT-9 y MT-10 (2026-10-21, implementados por Codex, revisados por Claude)

- **MT-4:** `EXEMPT_ROUTE_REGISTRY` (`permissions.js`) enumera las 52 rutas exentas de permisos por prefijo con su guardia propia, y `permissions-registry.test.js` falla si aparece una ruta exenta sin registrar o hay entradas obsoletas. No cambia el comportamiento en ejecución: una ruta nueva bajo esos prefijos sigue naciendo sin control de permisos hasta que la prueba obliga a registrarla. Las descripciones de guardia se corrigieron tras la revisión (la purga no tiene 2FA propia; solo `requirePlatformAdmin` y confirmación escrita).
- **MT-5:** auditoría de la exportación y del detalle de empresas del panel; aviso por correo a `PLATFORM_ADMIN_EMAILS` en purga y en creación/descarga de respaldos (solo acción, hora y correo del actor); prueba de cobertura de auditoría de las rutas de escritura de plataforma. **No** se añadieron triggers (la purga actualiza `platform_audit`). Un segundo superadministrador de respaldo sigue siendo una tarea operativa.
- **MT-6:** columna nueva `sales_docs.share_token_expires_at`; enlaces nuevos caducan a los 90 días (`SHARE_LINK_DAYS`), se renuevan al volver a compartir y se rotan si vencieron; límite de 60 solicitudes por minuto por IP; cabeceras `X-Robots-Tag: noindex, nofollow` y `Referrer-Policy: no-referrer`. **Los enlaces anteriores (sin vencimiento) siguen válidos**; hay que revocarlos manualmente o volver a compartirlos para que caduquen.
- **MT-7:** `tenant-sql-guard.test.js` + `tenant-sql-allowlist.json` (180 sentencias actuales; solo 18 clasificadas, 162 "pendiente de clasificar"). Evita que entren consultas sin filtro de empresa; no reduce las existentes.
- **MT-9:** la caché del cliente se vacía al cambiar o quitar el token y una respuesta en vuelo no la repuebla con otro token. Verificado por lectura de código y compilación; **no probado en navegador**.
- **MT-10:** en producción el SMTP se conecta a la IP ya validada y valida TLS contra el nombre original (`resolveSmtpTarget`). No probado contra un servidor SMTP real.
- **Revisión:** suite completa 138/138 verde, 0 `todo`; el cliente compila; se devolvieron dos correcciones documentales a Codex (guardias del registro y una etiqueta de la lista de SQL) y se verificaron.
