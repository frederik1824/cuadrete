# CUÁDRATE — QA de inteligencia de clientes

Fecha de la verificación: 20/10/2026. Rama `fix/analytics-codex` (sin integrar a la rama principal ni desplegada).

## Pruebas automáticas
Suite del servidor (`npm test --prefix server`): **134 pruebas, 0 fallos** (ejecutada varias veces seguidas para descartar intermitencias),
más `tsc -b` y compilación del cliente sin errores. Archivos principales:
`analytics-foundation`, `analytics-events`, `analytics-states`, `analytics-dashboard`, `analytics-health`, `analytics-retention`,
`analytics-resources`, además de `tenant-isolation` (inventario de rutas con identificador) y el resto de la suite del ERP.

Cobertura relevante:
- **Acceso**: 401 sin sesión, 403 para administradores de empresa y para superadmin sin 2FA en todas las rutas nuevas.
- **Estados**: nueva, configurada, activada, recurrente, cadencias diaria/semanal/mensual, razones y pluralización, reactivación.
- **Ficha**: estados, 404/400, hitos con más de 20 eventos, sin campos sensibles, auditoría.
- **Seguimiento**: tareas (duplicados, fechas, nota limpia), plantillas (variables y enlaces), vista previa sin envío, envío manual,
  límite de contactos, baja pública, empresas sin contacto verificado, fallo de correo sin contacto registrado, aislamiento entre empresas.
- **Recursos y configuración**: medición idempotente, exclusión de la empresa interna, ranking y filtros, validaciones, auditoría y bloqueo de
  los interruptores automáticos.
- **Garantías**: evaluar y medir no cambian suscripciones ni borran filas de negocio; el código de analítica no importa el servicio de correo.

## Rendimiento (datos sintéticos, una sola base SQLite local)
| Operación | 3 000 empresas | 10 000 empresas |
|---|---|---|
| Evaluación completa de todas | 1,1 s | 3,3 s |
| Medición de recursos | 48 ms | 165 ms |
| Resumen (overview) | 19 ms | 59 ms |
| Embudo / serie diaria / módulos | 1–19 ms | 3–76 ms |
| Cohortes (6 meses) | 177 ms | 591 ms |
| En riesgo (página 1) | 2 ms | 27 ms |

## Verificación en navegador (Playwright, datos sintéticos)
Dashboard con 42 empresas: Resumen, Actividad, Retención, En riesgo, Seguimiento, Recursos y Configuración, en escritorio, móvil (390 px) y
modo oscuro, sin errores de consola, sin peticiones fallidas inesperadas y sin desbordes. Ficha de salud abierta desde «En riesgo».
Flujo de seguimiento completo: tarea → vista previa → confirmación → envío → historial → baja desde el enlace → bloqueo posterior.
Guía de inicio de 3 pasos en modo avanzado y simple (descartar persiste). Guardado de configuración con aviso de reevaluar y error de validación.

## Pendiente o no verificado
- **Datos reales**: todo se probó con datos sintéticos; falta validar los números con empresas reales y con ≥ 30 días de histórico.
- **Correo real**: el envío usa un transporte simulado en pruebas; falta probar SMTP real y confirmar `APP_URL` en producción.
- **Modo oscuro/móvil**: revisión visual parcial de la ficha de salud y de Recursos/Configuración en oscuro (cargan sin errores).
- **Texto legal**: los mensajes de seguimiento y la política de conservación requieren validación legal.
- **Escala mayor**: más de 10 000 empresas o bases distintas de SQLite local no se probaron.
- **Integración y despliegue**: la rama no se ha fusionado ni desplegado; falta decidirlo.
