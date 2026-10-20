# Auditoría de analítica — Lote 1

Auditoría basada en el código del worktree. Las fechas citadas corresponden al estado de este lote.

## Empresas, usuarios, sesiones y suscripciones

- `POST /auth/register` valida datos, crea empresa y usuario dentro de una transacción, crea la suscripción, inicializa catálogo/configuración y crea sesión: [server/src/routes/auth.js](../server/src/routes/auth.js#L175) y [server/src/routes/auth.js](../server/src/routes/auth.js#L189). La empresa recibe `created_at` por defecto, nombre, RNC/email y `ui_mode='advanced'`/`ui_mode_pending=1`.
- `companies` almacena datos del tenant y `created_at`; `users` relaciona cada usuario con `company_id` y también tiene `created_at`; `sessions` guarda token, usuario y `created_at` [server/src/db.js](../server/src/db.js#L14). Las sesiones no tienen una marca de último acceso. `expires_at` se agregó después [server/src/db.js](../server/src/db.js#L468).
- `subscriptions` es una fila por empresa con plan, estado, ancla/ciclo, vencimientos y `updated_at`; no tiene `created_at` ni historial de planes. `plans` define límites/precio; `usage_cycles` mantiene facturas y montos por ciclo [server/src/db.js](../server/src/db.js#L501). Las reglas de ciclos, evaluación y consumo están en [server/src/subscription.js](../server/src/subscription.js#L1). `updated_at` no se interpreta como fecha de alta o conversión porque puede cambiar por otros motivos. La analítica no lee ni cambia estado contable o de suscripción.
- `ui_mode` y `ui_mode_pending` se agregaron a companies [server/src/db.js](../server/src/db.js#L468); el endpoint de empresa actualiza el modo y registra un evento de equipo [server/src/routes/catalog.js](../server/src/routes/catalog.js#L400).

## Onboarding y eventos

- “Primeros pasos” tiene cinco casillas: empresa/logo, secuencias/NCF, importación, equipo y primera factura [client/src/pages/Onboarding.tsx](../client/src/pages/Onboarding.tsx#L17). Actualmente se completan manualmente; `completed` es verdadero cuando todas las cinco claves son verdaderas [server/src/routes/import-center.js](../server/src/routes/import-center.js#L147). Dashboard muestra el aviso si esa marca no está completada ni descartada [client/src/pages/Dashboard.tsx](../client/src/pages/Dashboard.tsx#L154).
- `tour_progress` registra tours por usuario, estado/paso/fecha; no representa la configuración comercial [server/src/db.js](../server/src/db.js#L470), [server/src/routes/tours.js](../server/src/routes/tours.js#L1).
- `company_events` (eventos del equipo) guarda actor, acción, detalle y fecha. Hay eventos de invitación, cambio de perfil y modo, entre otros [server/src/db.js](../server/src/db.js#L693), [server/src/routes/catalog.js](../server/src/routes/catalog.js#L487). `platform_audit` guarda acciones de plataforma, objetivo, detalle, IP y fecha [server/src/db.js](../server/src/db.js#L650); no es un registro de actividad comercial del tenant.
- No existe una huella fiable de último inicio de sesión; `sessions.created_at` solo indica creación de sesión. Tampoco existen eventos previos para “primer reporte” o cambio histórico de plan/modo.

## Acceso de plataforma

- `platformAdmin` aplica `requirePlatformAdmin` al router completo [server/src/routes/platform-admin.js](../server/src/routes/platform-admin.js#L10). La guarda exige que el correo figure en `PLATFORM_ADMIN_EMAILS` y que `req.mfaVerified` sea verdadero [server/src/routes/auth.js](../server/src/routes/auth.js#L67). `PlatformPanel.tsx` es el panel visual actual [client/src/pages/PlatformPanel.tsx](../client/src/pages/PlatformPanel.tsx#L1); el Lote 1 no lo modifica.

## Tablas de negocio con `created_at`

El esquema define fechas de creación en `contacts`, `items`, `inventory_movements`, `sales_docs`, `purchase_docs` y `payments` [server/src/db.js](../server/src/db.js#L120), [server/src/db.js](../server/src/db.js#L145), [server/src/db.js](../server/src/db.js#L170), [server/src/db.js](../server/src/db.js#L205), [server/src/db.js](../server/src/db.js#L258), [server/src/db.js](../server/src/db.js#L301). También existen tablas auxiliares con fecha, pero no todas significan actividad significativa. POS usa `sales_docs.shift_id`; no existe tabla independiente de ventas POS [server/src/db.js](../server/src/db.js#L884).

## Configuración mínima verificable

Se considera `configured` cuando la empresa tiene RNC no vacío y al menos un producto/servicio propio o un cliente propio. El nombre no es señal, porque es obligatorio al registrarse; el nombre comercial no reemplaza el RNC. Se excluyen de los clientes las filas con `system_key`, el contacto “Consumidor final” y el contacto configurado como predeterminado en una caja POS. Esto evita contar datos sembrados: `seedCompany` crea “Consumidor final” como cliente y crea varias numeraciones fiscales activas por defecto [server/src/db.js](../server/src/db.js#L378), por lo que la numeración no mide una acción del usuario. La marca manual “completado” del onboarding tampoco es evidencia suficiente. `isConfigured(cid)` aplica el criterio al backfill. El RNC no tiene fecha de establecimiento; `configured_at` usa la fecha más temprana entre el primer producto propio y el primer cliente propio elegible, como aproximación disponible. Si no hay fecha temporal en esas evidencias, `configured_at` queda NULL y no se inventa un hito fechado.

## Métrica → ¿se puede calcular hoy? → fuente → qué falta instrumentar

| Métrica | ¿Se puede calcular hoy? | Fuente | Qué falta instrumentar |
|---|---|---|---|
| Registro de empresa | Sí | `companies.created_at` | Nada para el hito inicial; registro de eventos futuros usa el módulo analítico |
| Configuración mínima | Sí, RNC y catálogo propio; fecha aproximada | RNC, primer `items` propio o cliente propio elegible | No existe fecha de incorporación del RNC; catálogo histórico sin fecha queda sin hito fechado |
| Primera venta/factura | Sí | `sales_docs.created_at` | Eventos en punto de creación para evitar backfill futuro |
| Primer cobro/pago | Sí | `payments.created_at` | Instrumentar creación en Lote 2 |
| Primera compra/gasto | Sí | `purchase_docs.created_at` | Instrumentar creación en Lote 2 |
| Primer movimiento inventario | Sí | `inventory_movements.created_at` | Instrumentar creación en Lote 2 |
| Primera venta POS | Sí | `sales_docs.shift_id` y `created_at` | Instrumentar punto POS en Lote 2 |
| Operaciones significativas históricas por día | Sí, desde fechas de tablas existentes | Tablas anteriores y `created_at` | Instrumentar nuevas operaciones en Lote 2 |
| Último acceso de usuario | No | `sessions.created_at` solo crea sesión | Evento explícito de login; especificación lo deja NULL en este lote |
| Último uso significativo | Parcial, derivado de documentos | Fechas de negocio | Instrumentar con `touchActivity` en Lote 2 |
| Cambio de modo/plan histórico | No | estado actual y eventos generales insuficientes | Registrar eventos al cambiar estado |
| Primer reporte consultado | No | No hay registro de consultas | Instrumentar primer acceso en Lote 2 |
| Uso por recursos | No | No hay agregado por empresa/día | Captura periódica en lote posterior |

## Purga y privacidad

`purgeCompany` descubre y elimina tablas con `company_id`, incluyendo nuevas tablas analíticas, dentro de su transacción [server/src/legal.js](../server/src/legal.js#L197). `company_activity_daily` usa `id` y restricción única `(company_id, day)` para alinearse con las convenciones de aislamiento del repositorio; `retention_settings` es global y queda fuera de la purga. Eventos y agregados no copian montos, identificadores tributarios ni contenido documental.

## Lote 2 — Evento → punto de instrumentación

El backfill reconstruye agregados solo para días anteriores a `analytics_meta.instrumented_since`, inicializado al crear el esquema. Los eventos de hito usan claves únicas por empresa; el backfill histórico puede coexistir con la escritura en vivo.

| Evento | Punto de instrumentación |
|---|---|
| `registered`, `user_registered` | Registro completado tras la transacción de alta (`server/src/routes/auth.js:209`) |
| `user_registered` por invitación | Invitación aceptada (`server/src/routes/auth.js:174`) |
| `first_login` | Sesión de login creada y finalización 2FA (`server/src/routes/auth.js:249`, `server/src/routes/auth.js:272`) |
| `first_sale`, `first_pos_sale`; actividad significativa | `createSalesDoc`, tras emitir la factura (`server/src/routes/sales.js:250`); POS propaga el turno (`server/src/routes/pos.js:313`) |
| `first_payment`; actividad significativa | Ambas ramas de `createPayment` (`server/src/routes/money.js:191`, `server/src/routes/money.js:249`) |
| `first_purchase`; actividad significativa | Factura de compra/gasto menor en `createPurchaseDoc` (`server/src/routes/purchases.js:179`) |
| `first_inventory`; actividad significativa | Inserción real en `addMovement`, omite cantidad cero (`server/src/lib.js:161`) |
| `first_item`, `first_contact`, `configured` | Creación CRUD propia de catálogo y evaluación de `isConfigured` (`server/src/routes/catalog.js:48`) |
| `configured` | Actualización de empresa (`server/src/routes/catalog.js:426`) |
| `first_report`; actividad no significativa | Middleware del router de reportes, excluye dashboard y summary (`server/src/routes/reports.js:8`) |
| `plan_changed` | Aprobación/registro de pago de plataforma y actualización de suscripción (`server/src/routes/platform-admin.js:168`, `server/src/routes/platform-admin.js:375`) |
| `mode_changed` | Cambio efectivo de modo UI (`server/src/routes/catalog.js:415`) |

La instrumentación de actividad es best-effort: `recordActivity` y `touchActivity` capturan errores internamente para no propagar fallos de SQLite al ERP. Cada llamada a `touchActivity` hace un único upsert diario, sin lectura previa. Los movimientos derivados de ventas/compras y los pagos POS solo actualizan la máscara de módulos mediante `countOp:false`; así no duplican operaciones. Los ajustes/transferencias propios y las existencias iniciales importadas cuentan como actividad significativa. El día de negocio se calcula en `America/Santo_Domingo` (UTC−4) para las operaciones en vivo y el backfill usa `date(created_at,'-4 hours')`; `occurred_at` conserva su instante UTC ISO. La caché de hitos (máximo 10,000 claves) solo se actualiza tras el commit exterior; un rollback limpia los callbacks pendientes y deja que el hito pueda reintentarse.

## Motor de estados — Lote 3

La etapa de ciclo de vida avanza de `registered` a `configured` (RNC y catálogo propio según el criterio auditado arriba), `activated` al aparecer el primer día con operación significativa y `recurring` al alcanzar el mínimo de días activos configurado en 30 días o actividad en tres de los cuatro meses calendario recientes. Se conserva la etapa más avanzada ya guardada.

El estado se calcula por días desde la última actividad significativa. Los umbrales iniciales son 7, 15, 30 y 60 días; la cadencia usa la mediana de intervalos entre días activos de los últimos 365 días cuando hay al menos tres días activos. El umbral efectivo de cada estado es el máximo entre el umbral configurado y `cadence_factor × mediana`. Ejemplo: con mediana de 30 días y factor 2.5, el umbral de inactividad es 75 días: a los 35 días la empresa sigue activa y a los 80 queda inactiva. Con menos de tres días activos se usan umbrales fijos y la razón lo explica. Sin operaciones significativas, se cuentan los días desde la configuración mínima o, si no está configurada, desde el registro; la razón indica que nunca ha registrado una operación.

Una empresa recurrente también pasa a `at_risk` si tiene actividad y sus días activos en los últimos 30 días caen al menos 50% frente a los 30 anteriores. Las razones guardan códigos, explicaciones en español y valores numéricos/fechas, sin importes ni datos de personas. La tendencia compara operaciones significativas de dos ventanas de 14 días con tolerancia de ±30%.

Una transición de estado genera un evento deduplicado por estado y día. Si una empresa previamente inactiva vuelve a operar, se registra `reactivated` con el día de regreso y días transcurridos. Las evaluaciones usan exclusivamente agregados diarios, hitos previos y configuración mínima; no cambian suscripciones ni eliminan datos. Se excluyen empresas con un usuario cuyo correo está en `PLATFORM_ADMIN_EMAILS`. No existe una marca de demostración fiable en el modelo auditado, por lo que no se excluyen otras empresas por heurística.

## Lote 4a — Fórmulas del dashboard

### Retención a 7 y 30 días

La retención N se calcula sobre empresas registradas dentro del período
consultado (`from`–`to`) y al menos N+6 días antes de su final. Para cada empresa elegible se comprueba si existe
al menos un día con `significant_ops > 0` entre el día N y el día N+6, ambos
posteriores al día de registro. La tasa es empresas retenidas divididas entre
empresas elegibles, multiplicado por 100. Una empresa cuenta una sola vez aunque
tenga varias operaciones en esa ventana. Los filtros opcionales de plan y modo
se aplican a numerador y denominador.

### Límites de interpretación

- La conversión Gratis → pago cuenta únicamente eventos `plan_changed` dentro
  del rango, cuyo `meta.from_plan_code` sea `free` y cuyo
  `meta.to_plan_code` sea un código distinto de `free`.
- `history_since` expone `analytics_meta.instrumented_since`. Si hay menos de
  30 días de histórico, `history_note` indica que la conversión es parcial.
- `users_active` es `null`: el modelo actual no contiene una fecha fiable de
  último acceso. No debe interpretarse como cero usuarios activos.
- Las empresas internas son las que contienen un usuario cuyo correo está en
  `PLATFORM_ADMIN_EMAILS`. El motor de evaluación y las métricas comparten esta
  única regla.
