# Auditoría UI/UX y funcional — Devs_ERP

Fecha: 14/10/2026 · Rama inspeccionada: `redisenio-integral` (commit `66b2eb4`) · Herramienta: `playwright-cli` 0.1.22 (Chromium) · Auditor: Claude

## 1. Resumen ejecutivo

La plataforma está **estable**: en 58 rutas × 6 resoluciones (348 cargas) hubo **0 errores de consola, 0 excepciones JavaScript y 0 respuestas HTTP ≥ 400** de la API. Las pruebas del servidor pasan (9/9) y el cliente compila sin errores de tipos.

Los problemas reales están en tres frentes:

1. **Design System incompleto (visual, alto impacto):** el último commit (`66b2eb4`) y los de periodos/reportes usan clases CSS que **no existen** (`doc-kpis-bar`, `doc-kpi-label`, `doc-kpi-value`, `badge.success/danger/warning/info`). Resultado visible: las tarjetas KPI de 7 pantallas salen apiladas, sin padding y con el texto pegado al borde; los badges de estado de periodos salen sin color.
2. **Seguridad básica ausente (funcional, alto impacto):** sin límite de intentos de inicio de sesión y las sesiones nunca vencen.
3. **Datos de demostración que bloquean la facturación fiscal (funcional):** los contactos del `seedDemo` tienen RNC/cédula que el nuevo validador DGII rechaza; una empresa nueva con datos demo **no puede emitir una factura B01** sin corregir antes el contacto.

Además: móvil con scroll horizontal en Usuarios, objetivos táctiles < 44 px en ~55 % de los controles, 1 de cada 2 campos sin etiqueta accesible, bundle único de 986 kB, y deriva del Design System (602 estilos en línea, 221 colores hexadecimales sueltos en componentes).

| Severidad | Cantidad |
|---|---|
| Crítica | 0 |
| Alta | 4 |
| Media | 8 |
| Baja | 6 |

## 2. Alcance y método

- **Entorno:** copia aislada (API `:4200`, web `:5175`, base `audit.db` en carpeta temporal). No se usó el servidor `:4000` ni `server/devs_erp.db`. Datos de prueba cargados por API en la copia (facturas, cobros, anticipo, notas, POS, usuario cajero).
- **Código de producción:** no se modificó. Lo único creado son estos documentos y las evidencias en `docs/auditoria/`.
- **Barrido automatizado** (`playwright-cli run-code`): por cada ruta y resolución se midió scroll horizontal, elementos que se salen del viewport, botones sin nombre accesible, controles sin etiqueta, tamaño de objetivos táctiles, familias tipográficas, textos truncados, errores de consola y respuestas HTTP fallidas.
- **Resoluciones:** 375×812, 768×1024, 1366×768, 1920×1080, 2560×1440, 5120×1440.
- **Pruebas manuales dirigidas:** envío de formulario vacío, página 404, orden de tabulación y foco, Escape en modales, retorno de foco, permisos del rol cajero, intentos de login fallidos, build de producción.

## 3. Rutas inspeccionadas (58)

Inicio · Ventas: facturas (lista, detalle, nueva), recurrentes, recibos de caja (lista, detalle), notas de crédito, notas de débito (lista, detalle), anticipos, cotizaciones, conduces, órdenes · POS (`/pos`, `/punto-de-venta`) · Compras: facturas (lista, detalle, nueva), pagos, gastos menores, pagos recurrentes, notas débito, órdenes, anticipos · Contactos (lista, detalle) · Inventario: productos, ajustes, listas de precios, almacenes, categorías, atributos, valor de inventario · Bancos (lista, detalle) · Contabilidad: catálogo, períodos, entradas, libro diario · Reportes: índice, ventas por cliente, CxC, 607, 606, ITBIS, balance general, estado de resultados, balance de comprobación · Configuración: hub y 7 pestañas · 404.

Capturas organizadas por módulo en [`evidencias/`](evidencias/) con el patrón `<resolución>__<ruta>.png`.

## 4. Hallazgos

Formato abreviado; el detalle implementable está en [`BACKLOG_CORRECCIONES.md`](BACKLOG_CORRECCIONES.md). **Validación:** *Confirmado* = reproducido/medido en el navegador; *Probable* = deducido del código o de una medición indirecta.

### 4.1 Visuales / Design System

| ID | Sev. | Módulo · Ruta | Problema | Evidencia | Validación |
|---|---|---|---|---|---|
| UI-001 | Alta | Facturas, compras, cotizaciones, pedidos, recibos, contactos, inventario, bancos, períodos, reportes · `/ingresos/facturas` | Las tarjetas KPI usan `.doc-kpis-bar`, `.doc-kpi-label`, `.doc-kpi-value`, que **no están definidas** en `styles.css`. Se renderizan como 4 filas de ancho completo, sin padding, con el texto tocando la barra de color. Existe `.doc-kpi-card` y `.doc-kpi-val`/`.doc-kpi-sub`, pero el JSX usa otros nombres. | [laptop](evidencias/02-ventas/laptop__ingresos_facturas.png) · [móvil](evidencias/02-ventas/movil__ingresos_facturas.png) · [ultrawide](evidencias/02-ventas/ultrawide__ingresos_facturas.png) · [períodos](evidencias/08-contabilidad/laptop__contabilidad_periodos.png) | Confirmado |
| UI-002 | Media | Períodos, contactos, inventario, tablero · `/contabilidad/periodos` | `badge success/danger/warning/info` no existen (solo `green/red/amber/blue/gray`). El estado "Abierto/Cerrado" de períodos aparece sin color. Misma causa en Contactos (validación RNC), Items (stock) y Tablero (vencido). | [períodos](evidencias/08-contabilidad/laptop__contabilidad_periodos.png) | Confirmado en períodos; Probable en el resto (por código) |
| UI-003 | Media | Global | Controles de formulario con **Arial** en lugar de Inter en 7 rutas (`/ingresos/facturas/nueva`, `/gastos/facturas/nueva`, `/bancos/1`, `/contabilidad/catalogo`, `/configuracion`, `?tab=plantillas`, `?tab=correo`, `?tab=facturacion-electronica`): `input/select/textarea/button` no heredan `font-family`. | Medición `getComputedStyle` en el barrido | Confirmado |
| UI-004 | Media | Configuración · `/configuracion?tab=usuarios` (375 px) | La tabla de usuarios desborda 164 px: se cortan las columnas Estado y acciones. | [móvil](evidencias/10-configuracion/movil__configuracion_tab_usuarios.png) | Confirmado |
| UI-005 | Baja | Tablero · `/` | Con ventas concentradas en un solo día, el gráfico de área muestra una línea plana con un pico final; el eje X tiene 14 etiquetas muy juntas. No es un error de datos (verificado contra `/reports/summary`), pero comunica mal. | [gráfico](evidencias/01-inicio/grafico-ventas-3s.png) | Confirmado |
| UI-006 | Baja | Global (≥ 2560 px) | El contenido queda centrado con ~1 400 px útiles y enormes márgenes vacíos; la barra lateral y el encabezado sí escalan. | [ultrawide](evidencias/02-ventas/ultrawide__ingresos_facturas.png) | Confirmado (decisión de diseño pendiente) |
| UI-007 | Baja | 404 · `/ruta-inexistente` | Solo muestra "Página no encontrada"; sin botón para volver al inicio. | Medición de texto de `<main>` | Confirmado |
| UI-008 | Baja | Global | 602 atributos `style={{…}}` en componentes y 221 colores hexadecimales sueltos frente a 75 distintos en CSS: deriva del Design System (ver [`DESIGN_SYSTEM_AUDIT.md`](DESIGN_SYSTEM_AUDIT.md)). | Conteo con `grep` | Confirmado |

### 4.2 Responsive

| ID | Sev. | Hallazgo | Validación |
|---|---|---|---|
| UI-009 | Media | A 375 px entre 40 % y 70 % de los botones/enlaces miden < 44 px de alto (p. ej. `/`: 15 de 26; `/inventario/items`: 32 de 42; `?tab=numeraciones`: 51 de 61). | Confirmado |
| UI-004 | — | Ver arriba (Usuarios). Es la **única** ruta con scroll horizontal de página; en 768, 1366, 1920, 2560 y 5120 px no hubo ninguno. | Confirmado |

Sin hallazgos de scroll horizontal en tablet, laptop, escritorio, amplio ni ultrawide. El POS móvil ([captura](evidencias/03-pos/movil__pos.png)) muestra panel inferior plegable y tarjetas táctiles correctos.

### 4.3 Funcionales

| ID | Sev. | Módulo | Problema | Pasos | Validación |
|---|---|---|---|---|---|
| FN-001 | Alta | Autenticación | **Sin límite de intentos**: 8 intentos fallidos seguidos devuelven siempre 401, nunca 429 ni bloqueo. | `POST /api/auth/login` con clave errónea ×8 | Confirmado |
| FN-002 | Alta | Autenticación | **Las sesiones no vencen**: no hay columna de expiración y no existe código de caducidad en `routes/auth.js`. Un token robado sirve para siempre. | Revisión de `auth.js` + tabla `sessions` | Confirmado (código) |
| FN-003 | Alta | Onboarding / demo | `seedDemo` creaba contactos de ejemplo con identificaciones rechazadas por el validador de `dgii.js`. Con numeración B01 la factura se rechazaba. | Registrar empresa con `demo:true` y crear factura B01 a un contacto de ejemplo | Confirmado |
| FN-004 | Media | Listados | Sin paginación en pantalla: los listados cargan hasta 1 000 filas (`LIMIT 1000`) y no hay controles de página ni ordenamiento de columnas. Riesgo de lentitud con volumen real. | Inspección de listados y consultas | Probable (no se probó con 1 000 filas) |
| FN-005 | Baja | POS | `/pos` no tiene `<h1>` (los lectores de pantalla no anuncian la pantalla). | Barrido: `h1=[]` | Confirmado |

**Funciona correctamente (verificado):** formulario de factura vacío → "Selecciona un cliente."; Escape cierra solo el modal superior y **devuelve el foco al botón que lo abrió**; rol cajero recibe 403 en `/sales`, `/reports`, `/contacts`, `/bank-accounts`, `/users`, `/accounting` y 200 en `/pos`; aplicar anticipo, nota de débito y nota de crédito se reflejan en el detalle de la factura; el POS cobra, devuelve, cuadra caja.

### 4.4 Accesibilidad

| ID | Sev. | Hallazgo | Validación |
|---|---|---|---|
| UI-010 | Media | ~50 % de los campos visibles no tienen `<label>`, `aria-label` ni `aria-labelledby` (p. ej. nueva factura 7/16, factura de proveedor 8/14, listados 2/4 — filtros de fecha y búsqueda). | Confirmado |
| UI-011 | Baja | Botones de solo icono < 24 px: 5 en el tablero, 13 en el libro diario. | Confirmado |
| UI-012 | Baja | Campo de contraseña sin `autocomplete` (aviso de Chrome en consola). | Confirmado |

Foco por teclado: el navegador dibuja contorno nativo en todos los elementos probados (`outline: auto`), el orden de tabulación recorre barra lateral → contenido. No se detectó pérdida de foco en modales. **No se midió contraste AA** con herramienta; no hay afirmación al respecto.

### 4.5 Rendimiento

| ID | Sev. | Hallazgo | Validación |
|---|---|---|---|
| UI-013 | Media | Build de producción: **un solo chunk JS de 986 kB (268 kB gzip)** + 38 kB CSS; Vite avisa de chunks > 500 kB. Sin carga diferida por ruta. | Confirmado (`vite build`) |
| UI-014 | Baja | Se sirve `brand/logo.png` (**364 kB**) en barra lateral y login; ya existe `logo-devsdesign.png` (72 kB). | Confirmado |
| UI-015 | Baja | El reporte corresponde a una versión anterior: Inter, Saira y Manrope ahora se cargan desde archivos locales en `client/public/fonts`. | Probable |
| UI-016 | Baja | El tablero lanza 6 peticiones API al cargar y los listados 4; no se verificó si hay duplicadas. | Probable |

Los tiempos de carga medidos en el servidor de desarrollo (≈ 40–60 ms de DOMContentLoaded) **no son representativos de producción** y no se usan como resultado. No se midieron LCP ni CLS (el navegador no los reportó en la sesión).

## 5. Descartado tras verificar

- **"Barra lateral cortada a 768 px de alto"** en capturas de página completa: es un artefacto de la captura (la barra es `sticky` de 100 vh y tiene scroll interno; verificado con `scrollTop` = 199 tras la rueda del ratón).
- **Gráfico del tablero "vacío":** la primera captura salió durante la animación; a los 3 s se ve correctamente.
- **Error al actualizar un contacto por API:** fue un fallo de mi propio script de carga, no de la aplicación.

## 6. Limitaciones

- No se probaron: selectores de fecha nativos más allá de su presencia, ordenamiento y paginación (no existen), estados hover de todos los componentes, impresión/PDF, importadores CSV, conciliación bancaria, cierre anual, e-CF contra DGII y envío real de correo (probado antes con SMTP local).
- Las pruebas de escritura se hicieron solo en la copia aislada con datos ficticios.
- No se auditó contraste de color con herramienta ni lector de pantalla real.
- Sin credenciales de otro tenant, no se probó aislamiento entre empresas desde la interfaz.
- El directorio `docs/auditoria/.playwright-cli/` contiene snapshots y logs temporales del navegador; puede borrarse.

## 7. Recomendaciones

1. Corregir primero lo que **rompe la lectura de pantallas ya entregadas**: UI-001, UI-002, UI-003 (un solo lote CSS, bajo riesgo).
2. Cerrar los huecos de **seguridad** (FN-001, FN-002) antes de exponer el sistema fuera de la red local.
3. Arreglar el **seed demo** (FN-003) y revisar los 5 contactos inválidos de la base real con el contador.
4. Después: accesibilidad de formularios, objetivos táctiles, división del bundle, y una deuda planificada de estilos en línea.

Plan de ejecución: [`PLAN_TRABAJO_CLAUDE_CODEX.md`](PLAN_TRABAJO_CLAUDE_CODEX.md) · Pruebas de aceptación: [`CHECKLIST_QA_ERP.md`](CHECKLIST_QA_ERP.md)
