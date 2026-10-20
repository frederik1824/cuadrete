# CUÁDRATE — Monitoreo de recursos

Pestaña **Recursos** del portal (`/plataforma/inteligencia?tab=Recursos`). API: `/api/platform/analytics/resources/*` (solo superadmin + 2FA).
**Solo mide y reporta**: no borra, no limita ni restringe cuentas.

## Qué se mide (una fila por empresa y día en `resource_usage_daily`)
| Campo | Naturaleza |
|---|---|
| `rows_total` | **Conteo real** de filas de negocio con `company_id` (se excluyen analítica, sesiones y bitácora). |
| `docs_total` | **Conteo real** de ventas y compras (`sales_docs`, `purchase_docs`). |
| `attachments_bytes` | **Bytes reales** de imágenes de productos y logotipos. |
| `db_bytes_estimated` | **Estimación**: tamaño usado del archivo de base de datos (sin adjuntos) repartido en proporción a las filas de cada empresa, más sus adjuntos. |
| `ops_30d` | Operaciones registradas en los últimos 30 días (`company_activity_daily`). |

La interfaz y la API lo indican: «Los bytes por empresa son estimaciones proporcionales a sus filas».

## Cuándo se mide
Una vez por día de negocio, junto al planificador de evaluaciones (se ejecuta al arrancar y cada hora si toca), y a demanda con
«Medir ahora» (auditado como `platform.analytics.resources_collected`). Es idempotente: re-medir el mismo día actualiza la fila.
La empresa interna no se mide. Las mediciones se eliminan con la empresa.

## Qué se ve
- Tamaño real de la base de datos, empresas medidas, filas con empresa, adjuntos y cambio en 30 días.
- **Almacenamiento por estado de actividad**: sirve para ver cuánto ocupan las cuentas inactivas.
- **Empresas con más uso** (por uso estimado, filas, adjuntos u operaciones; filtrable por estado), con enlace a su ficha.
- API adicional: serie diaria de totales (`/timeseries`) y resumen por plan.

## Límites conocidos
- La estimación por empresa es proporcional a filas, no al tamaño físico exacto de cada fila; sirve para comparar, no para facturar.
- Las tablas sin `company_id` (por ejemplo, líneas hijas de documentos) no se cuentan directamente.
- No hay alertas ni acciones automáticas; el umbral o política de almacenamiento es una decisión humana (ver `CUADRATE_RETENTION_POLICY.md`).

## Rendimiento medido
Con datos sintéticos: 3 000 empresas → medición en ~50 ms; 10 000 empresas → ~165 ms.
