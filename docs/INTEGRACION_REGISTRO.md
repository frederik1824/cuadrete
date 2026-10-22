# Registro de integración: plan maestro y producción

Fecha: 2026-10-22. Fusión preparada en `integracion/plan-maestro-y-limpio`; la mecánica del índice y del injerto queda a cargo de Claude.

## Archivos con conflicto

| Archivo | Aporte del plan maestro | Aporte de producción | Resolución |
|---|---|---|---|
| `client/src/App.tsx` | Vista limpia y rutas protegidas de plataforma | Inteligencia de clientes y detalle de salud | Se conservaron lazy imports y rutas de inteligencia; requieren `platform_admin` y MFA verificado. |
| `client/src/components/Layout.tsx` | Menú de plataforma condicionado a vista de plataforma y preferencias de tema | Enlaces de reseñas e inteligencia | Se conservó la condición `!isPlatform` y el gating del superadministrador; se añadieron accesos a Retención, Recursos y Seguimiento como pestañas de Inteligencia. |
| `client/src/pages/DocForm.tsx` | Clave de idempotencia de envío | Formato de fecha adicional | Se conservaron `newIdempotencyKey` y `fdate`. |
| `client/src/pages/landing.css` | Posicionamiento del panel flotante | Posicionamiento ajustado a cero | Se conservó el desplazamiento del plan. |
| `client/src/styles.css` | Estilos del plan | Nuevas vistas de inteligencia y códigos duplicados | Se conservaron estilos existentes y se agregaron estilos de producción, usando variables del tema. |
| `server/src/db.js` | Consulta de estado transaccional | Hooks `afterCommit` | Se mantuvieron ambos mecanismos para respetar transacciones y ejecutar eventos tras confirmar. |
| `server/src/email-template.js` | Plantilla segura de correo | Marca visual, logo CID y enlaces de baja | Se integraron los estilos y marca, el escape HTML y la baja opcional; se recompuso `renderEmail` para incluir HTML y texto plano sin duplicados. |
| `server/src/index.js` | Bootstrap de ledger y huella de valores por defecto | Registro de módulos nuevos | Se conservaron ambos; se montaron routers de analítica, recursos, retención, guía, reseñas y retención pública antes/después de guards según su alcance. |
| `server/src/legal.js` | Borrado del `audit_log` controlado y registro de purga | Eliminación de reseñas de empresa/usuarios | Se ejecutan ambos dentro de la purga transaccional; el borrado general descubre y elimina tablas con `company_id` y descendientes por FK. |
| `server/src/mailer.js` | Notificación de acciones a administradores y protección para no registrar cuerpos con tokens en producción | Logo inline, clasificación de errores SMTP | Se conservaron notificaciones, branding, allowlist de staging, clasificación de errores y omisión de cuerpos sensibles en producción. |
| `server/src/routes/auth.js` | Normalización de identificadores | Aviso de registro y evento de analítica | Se conservaron las tres funciones; el aviso no lleva secretos. |
| `server/src/routes/catalog.js` | Auditoría de escrituras y cambios fiscales | Eventos/milestones de actividad | Se conservaron auditoría, transacción, filtro `company_id` y eventos de configuración. |
| `server/src/routes/import-center.js` | Límites de listados y truncamiento | Eventos de actividad e inventario | Se mantuvieron ambos y la validación de permisos y tenant. |
| `server/src/routes/money.js` | Auditoría de anticipos/pagos | Eventos y conteo de actividad | Se registran ambos dentro del flujo de escritura. |
| `server/src/routes/notifications.js` | Tope y encabezados de truncamiento | Aviso de nuevos registros para superadministrador | Se mantuvieron el tope, aislamiento por empresa y aviso solo para superadministrador con MFA. |
| `server/src/routes/platform-admin.js` | Notificaciones de acciones de plataforma | Errores SMTP explicados al administrador | Se combinaron ambas importaciones; el endpoint convierte fallos de entrega en 502 y conserva el rate limit y audit log. |
| `server/src/routes/purchases.js` | Paginación, idempotencia y auditoría | Eventos de actividad | Se mantuvieron todos; se eliminó import duplicado sin descartar funcionalidad. |
| `server/src/routes/reports.js` | Paginación | Eventos de uso | Se conservaron ambos. |
| `server/src/routes/sales.js` | Auditoría, con exclusión de e-CF | Eventos de ventas/POS | Se conservaron auditoría y eventos; no se alteró el contenido de facturación electrónica. |
| `server/test/tenant-isolation.test.js` | Expectativa de inventario de rutas | Rutas nuevas de retención | Se actualizó el conteo documentado a 148, manteniendo la comprobación de rutas con identificador. |

## Rutas y controles nuevos

- Analítica de plataforma (`/api/platform/analytics`): `platformAnalytics.use(requirePlatformAdmin)`. Sus agregados son visibles solo a superadministradores. La ruta de backfill/evaluación y visualización escribe `platform_audit` donde corresponde.
- Recursos (`/api/platform/analytics/resources`): `requirePlatformAdmin`; resumen, top, series y recolección. La recolección registra acción en auditoría de plataforma.
- Retención (`/api/platform/retention`): `requirePlatformAdmin`; cambios en plantillas y tareas se auditan. Las rutas de contacto validan empresa destino y registran eventos de plataforma.
- Retención pública (`/api/public/retention`): tokens firmados para preferencias de baja; no recibe ni devuelve datos de negocio.
- Guía (`/api/start-guide`): requiere sesión y se mapea al módulo settings; cada consulta filtra por `req.cid`.
- Reseñas: endpoints de usuario consultan/escriben la reseña propia; moderación de plataforma tiene `requirePlatformAdmin`; endpoints públicos de reseñas validan datos y consentimiento. La purga elimina por empresa o por usuarios de la empresa.
- Avisos de nuevos registros se adjuntan a notificaciones solo para superadministrador con MFA verificado.
- Las rutas exentas de permiso tienen entradas documentales en `EXEMPT_ROUTE_REGISTRY`; plataforma siempre mantiene guardia real en el router. La verificación dinámica de rutas forma parte de la suite.

## Tablas, SQL y purga

- Nuevas tablas de esquema: `activity_events`, `analytics_meta`, `company_activity_daily`, `company_health`, `retention_settings`, `retention_tasks`, `retention_templates`, `retention_contacts`, `company_comm_prefs`, `resource_usage_daily`, además de `reviews`.
- El esquema se conserva en `db.js` con `CREATE TABLE IF NOT EXISTS`/`addColumn`; no se trasladó a migraciones versionadas. Migraciones 1–4 permanecen intactas.
- Las tablas tenant conservan `company_id`; las lecturas de empresa usan `req.cid`. Las agregaciones transversales están limitadas a routers de plataforma con MFA y métricas explícitas.
- La purga enumera tablas con `company_id`, elimina las filas de la compañía y recorre claves foráneas para retirar descendientes; reseñas vinculadas por `user_id` también se eliminan. El rastro de auditoría de la purga se registra antes de eliminar el registro de empresa.
- El guard SQL añade consultas globales de `analytics_meta`, snapshots agregados de recursos y plantillas/tareas de retención a la allowlist con razón `plataforma/seguridad`, tras revisar guards y uso agregado.
- La huella de valores por defecto usa `defaultsSeedData()` de ledger/db; se elevó `DEFAULTS_REVISION` para que el bootstrap repare y vuelva a sembrar en todos los tenants existentes los valores semilla revisados (categorías 606, impuestos/retenciones ISR incluidos).

## Verificación pendiente

La suite `legal-purge` comprueba conteos de todas las tablas antes/después de purgar, incluyendo dinámicamente las nuevas tablas tenant; pasó. La suite completa terminó con 228 pruebas aprobadas. El build terminó correctamente, con una advertencia de minificación CSS sobre una regla `@supports` existente. No se hizo un arranque manual de servidor en configuración production simulada contra base temporal ni una prueba interactiva de MFA/rutas en navegador.
