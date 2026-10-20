# CUÁDRATE — Ficha de salud por empresa

Ruta: `/plataforma/inteligencia/empresas/:id` (API: `GET /api/platform/analytics/companies/:id/health`). Solo superadministradores con 2FA.
Cada consulta se audita (`platform.analytics.company_health.view`) sin guardar datos.

## Qué muestra
- **Identidad mínima**: nombre, plan, modo, fecha de alta.
- **Estado y etapa** con chips: estado de actividad, etapa del ciclo de vida, tendencia (al alza, estable, a la baja, sin datos suficientes) y días sin operar.
- **Hitos de adopción** con fecha: registro, configuración mínima, primera operación y primeros movimientos por módulo, reactivaciones.
  Si falta un evento, se usan las fechas de `company_health` como respaldo; los hitos no dependen del límite de eventos recientes.
- **Actividad significativa de 90 días** (gráfica con «Ver como tabla»).
- **Cadencia y umbral**: mediana de días entre días activos y umbral efectivo aplicado (o «Sin datos suficientes»).
- **Uso por módulo** (últimos 30 días): porcentaje de días con actividad por módulo y lista de módulos sin uso.
- **Por qué está en este estado**: razón principal destacada y demás razones con su dato.
- **Qué le falta**: pasos pendientes (por ejemplo, completar RNC o registrar la primera operación).
- **Cambios de estado**: historial desde que existe instrumentación; si no hay, se dice sin inventarlo.
- **Seguimiento**: tareas abiertas, historial de contactos, estado de baja y el flujo manual de contacto.

## Garantías
- 404 si la empresa no existe o es interna; 400 si el identificador es inválido; sin fugas entre empresas.
- Sin montos, correos completos ni contenido de documentos.
- Coherente con la lista «En riesgo»: mismo estado y misma razón (hay prueba automática).

## Cómo interpretar
La salud **no es un puntaje**: es una lista de razones explicables. «Sin datos suficientes» significa que la empresa tiene menos de 3 días
activos históricos o que el histórico instrumentado es corto; en ese caso solo se aplican los umbrales fijos.
