# Especificación maestra — Inteligencia y retención de clientes (CUÁDRATE)

Documento de arquitectura que obliga a todos los lotes. Principio central: **ayudar al cliente a usar CUÁDRATE, permanecer y crecer; no vigilar ni castigar.**

## 1. Alcance y no-alcance
- Módulo SOLO del portal de plataforma de DevsDesign (superadministradores con 2FA verificado, router `platformAdmin`, ver `server/src/routes/platform-admin.js`). Ninguna ruta de analítica es accesible a usuarios de empresa.
- Todas las métricas se calculan **por empresa** (tenant). Un usuario NO es una empresa; se distingue "empresas activas" de "usuarios activos".
- **Prohibido:** suspender, bloquear, eliminar o alterar datos/registros contables o fiscales de una empresa por inactividad; enviar mensajes automáticos; copiar montos, cédulas/RNC, documentos o datos comerciales a tablas de analítica; rastreo invasivo (sin pixeles, sin captura de pantalla, sin teclas).
- La política de suspensión preventiva existe SOLO como configuración (`suspension_review_enabled`, **false por defecto**) y como lista de revisión administrativa; **no hay código que suspenda**. Una prueba automática debe garantizar que ninguna función del módulo cambia `subscriptions.status` ni borra filas de negocio.
- No hay plazos legales de conservación inventados: cualquier plazo se deja como parámetro configurable SIN valor por defecto o marcado "pendiente de validación legal".

## 2. Datos disponibles hoy (auditoría del Lote 1 debe confirmarlos)
`companies.created_at`, `users` (por empresa), `sessions` (solo `created_at`; NO hay "último acceso"), `subscriptions`/`plans`/`usage_cycles`, `platform_audit`, tablas de negocio con `created_at` (`sales_docs`, `payments`, `purchase_docs`, `items`, `contacts`, `inventory_movements`, …), `companies.ui_mode`/`ui_mode_pending`, `tour_progress`, equipo/actividad (`teamEvents`). Por tanto muchas métricas pueden **reconstruirse (backfill)** a partir de `created_at` sin instrumentación nueva; la instrumentación solo es necesaria para eventos sin huella (cambio de modo, primer reporte consultado, etc.).

## 3. Modelo de datos (todas las tablas nuevas con `id` y `company_id`, índices adecuados, idempotentes con `CREATE TABLE IF NOT EXISTS`; se purgan con la empresa vía `purgeCompany`)
- `activity_events(id, company_id, event_type, module, user_id NULL, occurred_at, dedupe_key NULL UNIQUE por (company_id, dedupe_key), meta TEXT NULL)`: SOLO hitos y cambios de estado (registro, configuración completada, `first_*`, cambio de plan, cambio de modo, reactivación, primer reporte). `meta` ≤ 500 bytes, sin montos ni datos personales. NO se inserta un evento por cada venta.
- `company_activity_daily(company_id, day, ops_count, significant_ops, modules_mask, PRIMARY KEY(company_id, day))`: contadores agregados por día (upsert), sin importes.
- `company_health(company_id PK, lifecycle_stage, activity_state, registered_at, configured_at, activated_at, first_significant_at, last_significant_at, last_user_login_at NULL, active_days_30, median_gap_days, trend, computed_at, reasons TEXT)`: resultado de la evaluación (derivado, reconstruible).
- `lifecycle_events` / uso de `activity_events` para reactivaciones e hitos históricos (separado del estado actual).
- `retention_settings` (una fila global): umbrales y reglas (JSON validado), `updated_by`, `updated_at`; TODO cambio queda en `platform_audit`.
- `retention_tasks(id, company_id, kind, status, due_at, note, created_by, created_at, closed_at)`, `retention_templates(id, key, subject, body, active)`, `retention_contacts(id, company_id, template_key, sent_at, sent_by, channel)`, `company_comm_prefs(company_id, marketing_opt_out, opted_out_at)`.
- `resource_usage_daily(company_id, day, rows_total, docs_total, attachments_bytes, db_bytes_estimated, ops_30d)` (estimaciones etiquetadas como tales).

## 4. Definiciones (reglas explicables, nunca puntajes opacos)
- **Actividad significativa** = crear/emitir venta o factura, registrar cobro/pago, registrar gasto/compra, movimiento de inventario real, venta POS. NO cuentan: iniciar sesión, ver pantallas, editar perfil, crear contactos/productos aislados (son hitos de adopción pero no uso comercial sostenido).
- **Ciclo de vida** (`lifecycle_stage`, avanza y no retrocede): `registered` → `configured` (completó configuración mínima: datos de empresa + al menos un cliente o producto o numeración fiscal definida; el Lote 1 fija el criterio exacto con datos reales) → `activated` (primera actividad significativa) → `recurring` (uso recurrente: ≥ N días activos en 30 días, N configurable, por defecto 4, o cadencia mensual estable) .
- **Estado de actividad actual** (`activity_state`, puede cambiar): `active`, `follow_up` (≥7 d), `at_risk` (≥15 d o caída marcada frente a su patrón), `inactive` (≥30 d), `prolonged_inactive` (≥60 d). Umbrales por defecto configurables.
- **Cadencia**: antes de alertar se calcula la frecuencia histórica de la empresa (mediana de días entre días activos recientes). Umbral efectivo = max(umbral configurado, `cadence_factor` × mediana), `cadence_factor` configurable (2.5 por defecto). Una empresa que opera una vez al mes no se marca inactiva a los 30 días. Empresas con < 3 días activos históricos usan solo umbrales fijos y la razón lo dice.
- **Reactivación**: evento histórico (`reactivated`) cuando una empresa en `inactive`/`prolonged_inactive` vuelve a tener actividad significativa; NO es un estado permanente.
- **Plan**: `free` (código del plan gratis) frente a pago; "conversión Gratis → pago" desde `subscriptions`/cambios de plan registrados.
- **Salud**: lista de **razones** (`reasons[]` con código, texto y dato que la sustenta, p. ej. "Sin operaciones desde hace 41 días; su cadencia habitual es cada 9 días"). Cada clasificación debe poder explicarse.

## 5. Procesos y rendimiento
- Evaluación por lotes con `setInterval` en el patrón de `startPurgeScheduler` (`server/src/legal.js`), frecuencia configurable (por defecto diaria; también ejecutable manualmente por un superadministrador), procesando empresas en trozos, con límite de tiempo y sin consultas O(n²). Backfill idempotente ejecutable manualmente.
- Nunca consultas pesadas en cada petición de dashboard: se leen tablas agregadas (`company_health`, `company_activity_daily`, `resource_usage_daily`). Todas las consultas del portal filtran y paginan; exportaciones (CSV) limitadas y auditadas.
- Instrumentación: una función única `recordActivity(cid, type, {module, userId, dedupeKey})` y `touchActivity(cid, module)` (upsert diario) invocadas desde los puntos de creación existentes; deben ser baratas, a prueba de fallos (un error de analítica NUNCA rompe una operación del ERP: try/catch + log sin datos sensibles) y tolerar concurrencia.

## 6. Seguridad y privacidad
- Acceso: solo `isPlatformAdmin` + MFA verificado. Pruebas de acceso denegado a admins de empresa y usuarios.
- Auditoría en `platform_audit` de: cambios de configuración, ejecución manual de evaluaciones/backfill, creación/cierre de tareas, envíos manuales de mensajes, exportaciones y consulta de la ficha de salud de una empresa (solo acción, sin datos).
- Minimización: no se muestran correos/nombres de usuarios salvo el contacto administrador de la empresa en la ficha y solo si es necesario para un seguimiento; nada de montos en analítica.
- Logs sin datos personales. Retención de la analítica proporcional: `activity_events` y rollups se purgan con la empresa; opcionalmente poda de rollups > 13 meses (configurable).
- Aislamiento entre empresas: pruebas explícitas (la evaluación de A nunca lee/escribe B).

## 7. Comunicación (solo preparada)
- Plantillas editables en el portal (asunto/cuerpo con variables limitadas), usando el marco de marca de `server/src/email-template.js` y `sendPlatformMail`.
- **Ningún envío automático.** `auto_send_enabled=false` y sin implementación de envío masivo. Envío manual, uno a uno, por un superadministrador, respetando `marketing_opt_out`, frecuencia máxima de contacto configurable y registrando en `retention_contacts`. Enlace de baja en todo mensaje de recuperación (ruta pública con token firmado que activa `marketing_opt_out`). Los correos transaccionales (verificación, seguridad, facturación) no se ven afectados por la baja.

## 8. Experiencia del cliente (ayuda, no restricción)
- Empresas sin configuración completa o sin primera operación: guía de inicio de 3 pasos (Configura tu negocio → Agrega tu primer producto → Registra tu primera venta) dentro del ERP, reutilizando el componente/pantalla de "Primeros pasos" existente (`client/src/pages/Onboarding.tsx`, tarjeta en `Dashboard.tsx` y tablero Simple); se oculta sola al completar y es descartable. Sin bloquear nada.

## 9. Interfaz del portal (`/plataforma/inteligencia`)
Dentro de `client/src/pages/PlatformPanel.tsx`/nueva página lazy: pestañas Resumen · Embudo · Actividad · Retención (cohortes) · Empresas en riesgo · Recursos · Configuración. Filtros por rango de fechas, plan y modo. Gráficos con `recharts` (ya instalado, carga perezosa). Estados vacíos claros; tokens `--cq-*`, tema claro/oscuro, responsive; accesibilidad (títulos y resúmenes de texto de gráficos). Todo con datos reales; "no hay datos suficientes" cuando corresponda. Textos en español.

## 10. Lotes
1 Auditoría y arquitectura · 2 Instrumentación de eventos · 3 Estados de actividad · 4 Dashboard ejecutivo · 5 Ficha de salud por empresa · 6 Seguimiento y retención · 7 Monitoreo de recursos · 8 Panel de configuración · 9 Pruebas y documentación (CUADRATE_CLIENT_ANALYTICS.md, CUADRATE_RETENTION_POLICY.md, CUADRATE_CUSTOMER_HEALTH.md, CUADRATE_RESOURCE_MONITORING.md, CUADRATE_ANALYTICS_QA.md).

## 11. Reversión
Rama `fix/analytics-codex` desde `162b2eb` (etiqueta `PRE-ANALYTICS`). Todo es aditivo (tablas e índices nuevos, rutas nuevas): revertir = no fusionar la rama o `git revert -m 1` del merge; las tablas nuevas pueden quedar sin efecto. Ninguna migración modifica datos existentes.
