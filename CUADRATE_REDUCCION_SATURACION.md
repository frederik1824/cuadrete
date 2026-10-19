# Inventario de oportunidades para reducir saturación

Las observaciones de este inventario son inspección de código y/o de capturas E2E preexistentes (1280×720, 14 de octubre). No describen una sesión en vivo.

| Pantalla | Evidencia / situación | Cambio a evaluar | Salvaguarda |
|---|---|---|---|
| Navegación global | `Layout.tsx` declara 4 dominios, 11 items principales y 28 enlaces secundarios posibles | Jerarquía Simple de tareas frecuentes; avanzada bajo dominios colapsables o “Más herramientas” | No quitar rutas, no confundir visibilidad con autorización; preservar filtrado de permisos |
| Dashboard | `02_dashboard.png` enseña varios KPIs y un gráfico que baja del viewport | Prioridad a 4–5 decisiones operativas; información secundaria plegable | No alterar definición ni cálculo de KPI; confirmar datos API |
| Cliente | Formulario en `Contacts.tsx` ofrece datos de identidad, contacto, crédito, documento, lista y notas | Campos básicos primero; “Información adicional” para opciones no necesarias en primer alta | Mantener validación RNC/cédula y parámetros fiscales/documentales aplicables |
| Producto | `Items.tsx` combina tipo, precio, impuestos, costo, catálogo, variantes, imagen y stock | Paso inicial pequeño que varíe por producto/servicio/combos; stock y opciones avanzadas contextualizados | Mantener ITBIS, costo, trazabilidad, validación de inventario y operaciones existentes |
| Pago / gasto | `Payments.tsx` muestra dos modos de egreso y tabla de facturas/categorías | Etiquetar la decisión por intención y mostrar solo el formulario que aplica | No perder cuenta, método, fecha, factura asociada, categoría ni conciliación |
| Documentos de venta/compra | `DocForm.tsx` se comparte por tipos y rutas | Agrupar campos fiscales/administrativos; secciones colapsables para notas/configuración no esencial | No ocultar dato obligatorio ni emitir documentos distintos a los autorizados |
| Listado de contactos | 6 columnas declaradas en `Contacts.tsx` | Menos columnas en móvil; detalle bajo demanda y acciones por fila agrupadas | Mantener búsqueda, filtros, orden y saldos accesibles |
| Catálogo | 7 columnas declaradas en `Items.tsx` | Móvil con nombre, disponibilidad y precio; detalles secundarios en fila expandible | Mantener costo e impuesto localizables para perfiles autorizados |
| Reportes | `07_reports.png` combina resumen, gráfico y centro de reportes | Resumen ejecutivo primero; biblioteca y filtros después | Diferenciar flujo de caja, ventas y resultado estimado de utilidad contable |
| Configuración | `09_settings.png` muestra tarjetas temáticas y contenido continúa bajo el pliegue | Priorizar tareas frecuentes y hacer explícita la agrupación por dominio | Fiscalidad, usuarios, seguridad y respaldos no deben ocultarse de forma ambigua |

## Defectos de evidencia de QA

La captura `03_invoices.png` aterriza en “Página no encontrada”; `04_contacts.png` y `05_inventory.png` son capturas en blanco. Esos artefactos no permiten evaluar esas pantallas. Actualizar los recorridos E2E con rutas existentes y una espera explícita de contenido antes de capturar; validar URL, encabezado y ausencia de error antes de guardar.
