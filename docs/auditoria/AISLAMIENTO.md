# Auditoría de aislamiento entre empresas (S2)

Auditoría realizada sobre el worktree `fix/s2-codex`, incluyendo los 241 handlers registrados por Express (105 handlers con parámetros identificadores), las rutas públicas, el receptor e-CF por RNC y los servicios `ledger.js`, `pdf.js` y `backup.js`. Las rutas de negocio se agruparon por router en la tabla: sus lectores/mutadores por ID usan `req.cid` en la búsqueda inicial. Se revisaron también las claves foráneas recibidas del cliente.

| Ruta / área | Riesgo revisado | Estado |
|---|---|---|
| `/api/auth/*` | Usuario, sesión y empresa derivados de la sesión | sin fuga |
| `/api/contacts/*`, `/api/items/*`, catálogos, usuarios, perfiles y configuración (`routes/catalog.js`, `profiles.js`) | CRUD por ID (ganchos `afterSave`/`afterDelete`), claves foráneas de contactos e ítems | **corregida** (ver fugas 4 y 5) |
| `/api/sales/*` y `/api/purchases/*` | Documentos por ID, contactos, líneas, impuestos, almacén, centro de costo, plantillas, documento relacionado y remisiones | corregida |
| `/api/payments/*`, `/api/advances/*`, `/api/bank-accounts/*`, `/api/bank-transactions/*`, `/api/inventory/*` (`routes/money.js`) | Pagos, cuentas, conciliación, movimientos y referencias cruzadas | corregida |
| `/api/pos/*` | Caja, turnos, factura, contacto, artículo, plantilla y registro | sin fuga (400 en vez de 500 si falta `register_id`) |
| `/api/inventory-adjustments/*` | Ajuste, almacén, artículos y líneas | sin fuga |
| `/api/accounting/*` y `ledger.js` | Cuentas, períodos, asientos y apuntes por empresa | sin fuga |
| `/api/recurring/*` | Plantillas recurrentes y documentos/pagos generados | sin fuga |
| `/api/fixed-assets/*` | Activos y cuentas contables | sin fuga |
| `/api/ecf/*` y `/api/ecf/wizard/*` | Documentos emitidos/recibidos y referencias de empresa | sin fuga |
| `/api/dgii/*` | RNC/documentos de la empresa autenticada | sin fuga |
| `/api/sales/:type/:id/{pdf,share,events,email}` y `/api/public/docs/:token` | PDF, descarga y enlace compartido | sin fuga |
| `/api/public/ecf/:rnc/*` | Identificación por RNC, semilla y token ligados a `company_id` | sin fuga |
| `/api/reports/*` y exports | Consultas agregadas, CSV y relaciones por documentos | sin fuga |
| `/api/backups/*` | Respaldo y descarga de la base completa | corregida |
| `/api/platform/audit` y `/api/platform/support/*` | Datos globales de soporte y acciones de plataforma | protegida por `requirePlatformAdmin` (lista de correo + 2FA de sesión); `/api/platform` está exenta de `requirePermission` |
| `/api/support/tickets/*` | Lectura y escritura de tickets | cada consulta/mutación filtra `company_id`; `/api/support` está exenta de `requirePermission` y protegida por sesión |
| `/api/health` | Estado sin datos de empresa | n/a |

## Fugas encontradas

- **Media — conciliación bancaria:** `POST /api/bank-transactions/:id/reconcile` intentaba actualizar con `company_id`, pero respondía con una segunda lectura sin filtro. Un ID ajeno podía exponer la fila de otra empresa. Ahora valida primero pertenencia y responde 404 para IDs ajenos; la lectura de respuesta también filtra `company_id`.
- **Media — categoría de gasto en líneas:** la construcción común de líneas no validaba `category_id`. Una compra podía guardar la categoría de otra empresa, contaminando reportes y relaciones contables. Ahora `computeLines` valida que la categoría pertenezca a `cid` y devuelve error 400.
- **Alta — respaldos globales:** antes `/api/backups` dependía solamente del administrador de la empresa, aunque el archivo contiene datos de toda la plataforma. Con `PLATFORM_ADMIN_EMAILS` configurada, la lista, creación y descarga quedan limitadas a los correos indicados (comparación sin distinguir mayúsculas). Si no se configura, se mantiene el acceso previo para no interrumpir desarrollo; debe configurarse en producción.

- **Alta — escritura entre empresas en el CRUD genérico (hallada en la verificación del 15/10/2026, no en la auditoría estática):** `PUT /api/bank-accounts/:id` y `DELETE` con el token de otra empresa ejecutaban los ganchos `afterSave`/`afterDelete` de `crud()`, que consultan y actualizan por id **sin empresa**: B podía renombrar las cuentas bancarias y contables de A y, al borrar, desvincular y **eliminar la cuenta contable de A**. Afectaba a las 12 entidades de `crud()` con ganchos. Ahora `PUT` y `DELETE` exigen primero que el registro sea de la empresa (404 si no), antes de cualquier gancho.
- **Media — claves foráneas ajenas en contactos e ítems:** `contacts.price_list_id`, `contacts.default_template_id`, `items.category_id` e `items.tax_id` aceptaban ids de otra empresa. `crud()` ahora valida `refs` (campo → tabla) y responde 400.
- **Baja — robustez:** `GET /api/pos/catalog` sin `register_id` respondía 500; ahora 400.

## Pruebas automáticas

- `server/test/tenant-sweep.test.js` (**barrido dinámico**): registra dos empresas (A con datos de demostración), descubre todas las rutas del servidor interceptando `app.use`, y con el token de B llama **cada ruta con parámetros usando ids reales de A** (~2 000 llamadas) y los listados con filtros ajenos. Exige: ninguna respuesta contiene datos de A (marcadores de texto), los datos de A no cambian (huella por tabla), ninguna ruta responde 5xx, y tras enviar POST/PUT/PATCH con claves foráneas de A en el cuerpo ninguna fila de B apunta a filas de A (se leen las claves foráneas declaradas en el esquema). Una ruta nueva queda cubierta automáticamente.
- `server/test/tenant-isolation.test.js`: casos dirigidos (documentos, ítems, conciliación, categoría de gasto, `PLATFORM_ADMIN_EMAILS`).

Límite conocido: las claves foráneas **no declaradas** en el esquema SQL no se detectan automáticamente (se cubren con `refs` en `crud()` y con validaciones explícitas en `lib.js`/rutas de documentos); revisar al añadir columnas `*_id` nuevas.

Exenciones públicas deliberadas: `/api/health`; `/api/auth/register` y `/login` (flujos públicos); el receptor `/api/public/ecf/:rnc/*` (RNC + semilla/token ligados a una empresa); `/api/public/docs/:token` (token aleatorio por documento).

Exenciones de permisos por módulo: `/api/platform/*` usa exclusivamente `requirePlatformAdmin`, que exige correo incluido en `PLATFORM_ADMIN_EMAILS` y una sesión con 2FA verificada. Las sesiones temporales del login de plataforma solo admiten `/auth/mfa/*` hasta activar 2FA. `/api/support/*` usa la sesión de usuario y valida pertenencia del ticket a `req.cid`. `/api/subscription/*` queda reservado a su middleware por empresa cuando se incorpore P1.
