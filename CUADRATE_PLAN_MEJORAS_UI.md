# Plan priorizado de mejoras UI

Este plan convierte hallazgos de código en trabajo futuro; **no se implementó ninguna mejora** en esta auditoría. P0 significa bloquear o aclarar antes de rediseñar; no implica que la operación de negocio esté rota.

| Prioridad | Objetivo / pantalla | Archivos probables | Dependencias | Riesgo / complejidad | Criterio de aceptación y regresión |
|---|---|---|---|---|---|
| P0 | Hacer confiable la evidencia E2E de ventas, clientes e inventario | `client/e2e/audit-ui.spec.ts` o script que genera screenshots; revisar `App.tsx` y base de rutas | Sesión no productiva y rutas reales | Bajo / baja | Capturas con URL y título correctos, datos ficticios y contenido cargado; sin screenshot blanco ni página 404 |
| P0 | Completar auditoría en vivo de ambos modos y herramienta de referencia | Sin cambios de producto; artefactos de auditoría | Autorización del navegador existente | Medio / media | Capturas equivalentes, dimensiones anotadas, lista de rutas, no exponer datos sensibles |
| P0 | Acordar tareas top de Modo Simple con usuarios | Producto/UX | Sesión usable de Simple y comerciantes de prueba | Medio / media | 5 tareas priorizadas con baseline observado, lenguaje validado y criterios por tarea |
| P1 | Reducir complejidad del dashboard Simple | `Dashboard.tsx`, posible composición compartida, `styles.css` | Identificar datos y endpoint ya disponibles | Alto / media | Indicadores trazables; actividad/CTA clara; Avanzado conserva vista y permisos; comparar capturas escritorio/móvil |
| P1 | Divulgación progresiva en formulario cliente | `Contacts.tsx` | Revisión legal/fiscal de campos que no pueden plegarse | Medio / media | Alta simple solicita lo indispensable; campos adicionales accesibles; pruebas de validación RNC/cédula y edición |
| P1 | Flujo inicial de producto contextual por tipo | `Items.tsx` | Mapa de dependencias de impuestos e inventario | Alto / alta | Servicio no muestra stock; producto conserva campos de stock; combo conserva componentes; regresión API y edición |
| P1 | Entrada de venta orientada a intención | `Pos.tsx`, `DocForm.tsx`, `Layout.tsx` | Prueba de primera venta, matriz fiscal y permisos | Alto / alta | Usuario de prueba identifica venta rápida vs documento completo; NCF/e-CF mantiene guardrails; pruebas POS y facturación |
| P1 | Simplificar lenguaje del egreso | `Payments.tsx`, rutas de compras/pagos | Inventariar categorías y cuenta requeridas | Medio / media | Gasto directo y pago de factura se distinguen; cada dato se persiste; reporte y conciliación no cambian |
| P2 | Jerarquía responsive en tablas | `DataTable.tsx`, `datatable.css`, `Contacts.tsx`, `Items.tsx` | Diseños para tablet/móvil | Medio / media | Columnas prioritarias en móvil; acciones por teclado; filtros, orden y paginación continúan disponibles |
| P2 | Reducción progresiva en reportes/configuración | `Reports.tsx`, `Settings.tsx` | Prueba de descubribilidad y revisión fiscal | Medio / media | Primer uso orientado; opciones avanzadas localizables; no se eliminan reportes/configuraciones |
| P3 | Pulido tipográfico/espaciado y estados | `styles.css`, `datatable.css`, componentes `ui.tsx` | Hallazgos medidos de accesibilidad | Bajo / media | Design system consistente; focus/hover/reduced motion; contraste documentado por pares medidos |

## Componentes a reutilizar o evaluar

- `Layout.tsx` y el registro de rutas para la organización de navegación (sin duplicar módulos).
- `PageHeader`, `DataTable`, `Empty`, `SearchInput`, `Modal`, `Field` de `components/ui.tsx` para mantener comportamientos y foco compartidos.
- Formularios y API existentes por tipo de documento, en lugar de servicios alternos por modo.
- Dashboard actual como fuente de patrones/datos; cualquier vista Simple debe ser una composición con parámetros, no un duplicado de lógica financiera.

## Secuencia segura

1. Reponer el acceso autorizado al navegador y capturar baseline completo.
2. Validar tareas y campos indispensables con usuarios y responsables fiscales.
3. Especificar arquitectura por empresa, permisos y feature presentation flags, si modo aún no existe en la rama evaluada.
4. Implementar un módulo a la vez, comenzando por dashboard y primer alta/venta.
5. Ejecutar regresión de funcionalidades avanzadas, permisos, fiscalidad y responsive antes de ampliar.
