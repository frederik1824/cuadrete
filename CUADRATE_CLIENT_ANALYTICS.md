# CUÁDRATE — Inteligencia de clientes (analítica del portal de plataforma)

Principio: **ayudar al cliente a usar CUÁDRATE, permanecer y crecer; no vigilar ni castigar.** Este módulo es solo del portal de
plataforma de DevsDesign. Ninguna ruta de analítica es accesible a usuarios de empresas.

## Quién puede verlo
Solo superadministradores con verificación en dos pasos (2FA). Las rutas viven bajo `/api/platform/analytics`, `/api/platform/retention`
y se protegen con `requirePlatformAdmin`. La interfaz está en `/plataforma/inteligencia` (menú Plataforma → Inteligencia de clientes).

## Qué mide
Todo se calcula **por empresa** (no por usuario). Se excluyen las empresas internas (las de los superadministradores).

| Concepto | Definición |
|---|---|
| Actividad significativa | Venta/factura, cobro o pago, compra o gasto, movimiento de inventario real, venta POS. **No** cuentan iniciar sesión, ver pantallas ni crear un contacto o producto aislado. |
| Ciclo de vida (no retrocede) | `registrada` → `configurada` (RNC + al menos un producto o cliente propio) → `activada` (primera actividad significativa) → `recurrente` (≥ 4 días activos en 30 días, configurable). |
| Estado de actividad (puede cambiar) | `nueva`, `activa`, `seguimiento` (≥ 7 d), `en riesgo` (≥ 15 d o caída marcada), `inactiva` (≥ 30 d), `inactividad prolongada` (≥ 60 d). Umbrales configurables. |
| Cadencia | Antes de alertar se mide la frecuencia propia de la empresa. Umbral efectivo = máx(umbral configurado, factor × mediana de días entre días activos). Con menos de 3 días activos se usan solo los umbrales fijos y la razón lo dice. |
| Reactivación | Evento histórico cuando una empresa inactiva vuelve a operar. No es un estado permanente. |
| Razones | Cada clasificación trae una explicación con el dato que la sustenta (por ejemplo: «Sin operaciones desde hace 41 días; su cadencia habitual es cada 9 días»). No hay puntajes opacos. |

## Pestañas del portal
1. **Resumen**: empresas, nuevas, configuradas, activadas, activas 7/30 días, inactivas, en riesgo, reactivadas, registro → activación,
   retención 7/30 días, Gratis → pago, embudo de adopción, distribución por plan y por modo.
2. **Actividad**: empresas por período (día/semana/mes) y operaciones significativas; uso por módulo.
3. **Retención**: cohortes mensuales.
4. **En riesgo**: tabla filtrable (estado, días mínimos, tendencia, plan, modo, etapa) con la razón de cada empresa; cada fila abre la **ficha de salud**.
5. **Seguimiento**: tareas manuales y plantillas de mensajes (ver `CUADRATE_RETENTION_POLICY.md`).
6. **Recursos**: monitoreo de uso (ver `CUADRATE_RESOURCE_MONITORING.md`).
7. **Configuración**: umbrales y parámetros, con auditoría.

Todas las gráficas ofrecen «Ver como tabla». Los números muestran «datos insuficientes» cuando corresponde (por ejemplo, conversiones con
menos de 30 días de histórico instrumentado).

## De dónde salen los datos
- **Hitos** (`activity_events`): registro, configuración, primera venta/cobro/compra/inventario/POS, reactivaciones. Solo hitos, no un evento por operación.
- **Rollups diarios** (`company_activity_daily`): contadores por empresa y día (sin importes) y máscara de módulos usados.
- **Salud** (`company_health`): resultado de la última evaluación; es derivado y reconstruible.
- **Histórico**: un *backfill* (botón «Reconstruir histórico») reconstruye hitos y días a partir de las fechas de creación existentes.
  Lo anterior a la instrumentación se marca como reconstruido; las conversiones Gratis → pago solo son fiables con ≥ 30 días instrumentados.
- Zona horaria de negocio: `America/Santo_Domingo` (UTC−4).

## Privacidad y minimización
- Sin montos, RNC de terceros, documentos, cédulas ni datos comerciales en las tablas de analítica; `meta` de eventos ≤ 500 bytes.
- Sin rastreo invasivo (sin píxeles, grabaciones ni captura de teclas). Iniciar sesión **no** es actividad significativa.
- En la ficha solo se muestra el contacto administrador (con el correo enmascarado) y únicamente en el flujo de seguimiento.
- Se purga con la empresa (`ON DELETE CASCADE`); la bitácora de plataforma conserva solo la acción, sin datos personales.

## Rendimiento
La evaluación corre por lotes (diaria por defecto, configurable) con límite de tiempo, o manualmente con «Reevaluar ahora». El dashboard
lee tablas agregadas, no recorre datos de negocio. Mediciones en `CUADRATE_ANALYTICS_QA.md`.

## Lo que este módulo NO hace
No suspende, bloquea, elimina ni altera datos contables o fiscales por inactividad; no envía mensajes automáticos. Hay pruebas
automáticas que lo garantizan. Ver `CUADRATE_RETENTION_POLICY.md`.

## Archivos principales
`server/src/analytics/` (`events.js`, `backfill.js`, `evaluate.js`, `metrics.js`, `health.js`, `retention.js`, `resources.js`, `settings*.js`),
`server/src/routes/platform-analytics.js`, `platform-retention.js`, `platform-resources.js`, `start-guide.js`,
`client/src/pages/PlatformIntelligence.tsx`, `CompanyHealth.tsx`, `client/src/components/analytics/`. Especificación: `docs/ANALYTICS_SPEC.md`.

## Reversión
Las tablas son aditivas (`CREATE TABLE IF NOT EXISTS`). Para retirar el módulo basta quitar el montaje de las rutas en `server/src/index.js`
y la ruta `/plataforma/inteligencia`; no hay cambios destructivos en tablas de negocio.
