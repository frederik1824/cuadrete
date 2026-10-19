# INFORME DE AUDITORÍA QA & UI/UX — DEVS_ERP

**Fecha:** 15 de Octubre, 2026  
**Entorno de Auditoría:** Aislado (API puerto 4600 / Web puerto 5600, BD `/tmp/audit.db`)  
**Rama:** `audit/ui-antigravity`  
**Herramienta:** Playwright (Chromium automatizado)  

---

## 1. RESUMEN EJECUTIVO Y MÉTRICAS

| Métrica | Valor |
| :--- | :--- |
| **Rutas auditadas** | 101 rutas únicas (15 públicas + 86 privadas/operativas) |
| **Puntos de inspección (Rutas × 4 Viewports)** | 404 pantallas evaluadas |
| **Viewports probados** | Móvil (375×812), Tablet (768×1024), Laptop (1366×768), Desktop (1920×1080) |
| **Bugs / Hallazgos detectados** | 3 |
| **Bugs resueltos en código** | 3 |
| **Bugs pendientes** | **0** |
| **Flujos interactivos validados** | 8 (Contactos, Inventario con imagen, Facturación, Print media, POS, DGII 606/607, Permisos Cajero) |
| **Pruebas de Backend (`server`)** | 79 / 79 pasadas (100%) |
| **Build Frontend (`client`)** | Limpio (`tsc -b && vite build` en 2.45s) |

---

## 2. TABLA DETALLADA DE HALLAZGOS Y RESOLUCIONES

| ID | Ruta | Viewport(s) | Severidad | Descripción del Problema | Solución Aplicada en Código | Estado | Capturas de Evidencia |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **BUG-01** | `/seguridad/2fa` | Móvil (375px) | **Media** | **Desborde Horizontal:** El contenedor de secreto de configuración no envolvía (`flex-wrap`) la clave Base32 larga junto al botón "Copiar secreto", generando 37px de desborde horizontal en pantallas estrechas. | Se añadieron las clases `.mfa-secret-row` y `.mfa-secret-code` con `flex-wrap: wrap`, `word-break: break-all` y `overflow-wrap: anywhere` en `client/src/pages/Platform.tsx` y `client/src/styles.css`. | **RESUELTO** | Antes: `audit/screenshots/seguridad-2fa-375.png`<br>Después: `overflow: 0px` verificado |
| **BUG-02** | `/configuracion?tab=usuarios` | Todos (375px, 768px, 1366px, 1920px) | **Media** | **Error de Consola (403 Forbidden):** Al acceder un usuario sin rol `admin`, `UsersTab` intentaba consultar incondicionalmente `/profiles` y `/team-activity`, disparando 4 errores 403 en consola y mostrando bloques vacíos. | Se condicionó la llamada a `useFetch(isAdmin ? '/profiles' : null)` y `useFetch(isAdmin ? '/team-activity' : null)` en `client/src/pages/Settings.tsx`, y se ocultó la sección administrativa de actividad para no administradores. | **RESUELTO** | Antes: `audit/screenshots/configuracion-usuarios-*.png`<br>Después: Consola limpia (0 errores) |
| **BUG-03** | Modales globales (`.modal`, `.overlay`) | Todos | **Alta** | **Conflicto de Stacking / Z-Index:** La base de z-index de los modales estaba fijada en `100` (`100 + stackIndex * 10`), mientras que el banner flotante de guías turísticas (`.tour-offer`) tenía `z-index: 1100`. Cuando un modal se abría en pantallas con oferta de tour, el banner se superponía e interceptaba clics en los botones de acción ("Guardar", "Cancelar"). | Se elevó la base de `zIndex` de `Modal` a `1300` en `client/src/components/ui.tsx`, `.overlay` a `1300` y `.toasts` a `1400` en `client/src/styles.css`. | **RESUELTO** | Evidencia: Flujo interactivo de creación de cliente e ítem completado sin interferencias |

---

## 3. PRUEBAS DE FLUJOS INTERACTIVOS (E2E)

Se ejecutó la suite interactiva `client/e2e/test-interactive-flows.mjs` validando los flujos críticos con usuarios reales en la base de datos de prueba:

1. **Autenticación:**
   - Inicio de sesión con usuario `usr@devs.test` y token en `localStorage` (`devs_erp_token`).
2. **Contactos (`/contactos`):**
   - Apertura de modal de creación.
   - Creación exitosa de contacto con RNC validado.
   - Guardado y refresco automático de la tabla.
   - Evidencia: `audit/screenshots/flow-contacto-creado.png`.
3. **Inventario (`/inventario/items`):**
   - Apertura de modal "Nuevo ítem".
   - Carga de imagen PNG (procesamiento de thumbnail en canvas y subida).
   - Configuración de precio e impuestos.
   - Guardado y visualización en catálogo con miniatura.
   - Evidencia: `audit/screenshots/flow-producto-creado.png`.
4. **Ventas y Facturación (`/ingresos/facturas/nueva`):**
   - Formulario de factura con NCF, desglose de ITBIS y montos en RD$.
   - Evidencia: `audit/screenshots/flow-factura-nueva.png`.
5. **Estilos de Impresión (`@media print`):**
   - Emulación de `@media print` en listado de facturas.
   - Verificación de ocultamiento de sidebar, barra de navegación superior y botones flotantes.
   - Fondo blanco forzado y legibilidad optimizada.
   - Evidencia: `audit/screenshots/flow-facturas-print-media.png`.
6. **Módulo POS (`/pos`):**
   - Carga de interfaz táctil/caja, visualización de productos y turnos.
   - Evidencia: `audit/screenshots/flow-pos.png`.
7. **Reportes Fiscales DGII (`/reportes/dgii-606` y `/reportes/dgii-607`):**
   - Carga de reporte mensual de compras y ventas según norma DGII.
   - Visualización de columnas fiscales oficiales y botones de exportación.
   - Evidencias: `audit/screenshots/flow-reporte-dgii-606.png`, `flow-reporte-dgii-607.png`.
8. **Seguridad y Control de Acceso por Rol (Cajero `caj@devs.test`):**
   - Intento deliberado de navegación directa hacia:
     - `/ingresos/facturas` ➔ **Bloqueado / Redirigido**
     - `/contabilidad/catalogo` ➔ **Bloqueado / Redirigido**
     - `/reportes` ➔ **Bloqueado / Redirigido**
     - `/configuracion` ➔ **Bloqueado / Redirigido**

---

## 4. INTEGRIDAD DEL SISTEMA Y REGRESIONES

- **Backend Test Suite:** `npm test --prefix server`
  - Total tests: 79
  - Pasados: 79 (100%)
  - Fallidos: 0
- **Compilación Frontend:** `npm run build --prefix client`
  - TypeScript: 0 errores (`tsc -b`)
  - Vite: Build de producción completado en 2.45s sin advertencias de sintaxis ni chunks rotos.
- **Rerun de Auditoría Automatizada:** 404 evaluaciones completas ejecutadas tras los fixes con **0 hallazgos detectados**.

---

## 5. AUDITORÍA Y REFINAMIENTO PREMIUM: VENTAS E INGRESOS

**Fecha:** 16 de Octubre, 2026  
**Alcance:** Recorrido integral de todos los submódulos de Ventas e Ingresos:
1. Facturas de venta (`/ingresos/facturas`, `/ingresos/facturas/nueva`, `/ingresos/facturas/:id`)
2. Cotizaciones (`/ingresos/cotizaciones`)
3. Órdenes de venta (`/ingresos/ordenes`)
4. Notas de crédito (`/ingresos/notas-credito`)
5. Notas de débito (`/ingresos/notas-debito`)
6. Conduces / Remisiones (`/ingresos/conduces`)
7. Recibos de caja / Cobros (`/ingresos/pagos`, `/ingresos/pagos/:id`)
8. Anticipos de clientes (`/ingresos/anticipos`)
9. Facturación recurrente (`/ingresos/recurrentes`)

### Hallazgos Específicos Corregidos en Ventas e Ingresos

| ID | Módulo / Ruta | Viewports | Severidad | Descripción del Hallazgo | Corrección Aplicada | Estado | Evidencias |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **BUG-SALES-01** | `DocList` (`/ingresos/cotizaciones`, `ordenes`, `notas-credito`, `conduces`) | Todos (375px, 768px, 1366px, 1920px) | **Media** | **Incongruencia Semántica en KPIs:** Documentos no cobrables (cotizaciones, conduces, notas de crédito) mostraban etiquetas genéricas o no aplicables ("Completados / Facturados · Convertidos a factura", "Pendientes de conversión"). | Se implementó renderizado condicional de tarjetas KPI adaptado a cada tipo de documento: `credit_note` (Total Acreditado, Notas Aplicadas, Efectividad), `remission` (Total Conduces, Facturados, Pendientes), `quote` (Volumen Cotizado, Aceptadas, Abiertas) y `order` (Volumen, Completadas, Pendientes). | **RESUELTO** | `post-sales-quotes.png`, `post-sales-orders.png`, `post-sales-credit-notes.png`, `post-sales-remissions.png` |
| **BUG-SALES-02** | Listados de Ventas (`DocList`, `PaymentsList`) | Móvil (375px) | **Media** | **Desborde Horizontal en Cabecera de Listado:** El grupo de filtros de fecha (`.doc-date-range-group`) y las pestañas de estado (`.doc-list-tabs`) forzaban un ancho de 453px en pantallas de 375px. | Se agregaron reglas responsivas en `styles.css` con `overflow-x: auto` en pestañas, `flex-direction: column` y `min-width: 0` en cabeceras móviles, y `overflow: hidden` en `.card`, eliminando el desborde a 0px exactos en 375px. | **RESUELTO** | Antes: `scroll=453 > win=375`<br>Después: `hasOverflow: false` (scroll=375) |
| **BUG-SALES-03** | `PaymentsList` (`/ingresos/pagos`) | Todos | **Baja** | **Filtros Incompletos en Interfaz:** La API soportaba filtrado por fechas y cuenta bancaria, pero el toolbar carecía de selectores para cuenta y fechas. | Se incorporó el selector de cuentas bancarias y el rango de fechas "Desde / Hasta" con diseño responsivo y conectado a los query params. | **RESUELTO** | `post-sales-payments.png` |
| **FEAT-SALES-04** | Todos los módulos de Ventas | Todos | **Mejora** | **Animaciones de Montos:** Los montos numéricos cambiaban abruptamente sin transición visual interactiva. | Se integró el componente `<AnimatedMoney>` con microinteracciones visuales (`amountBumpUp`, `amountBumpDown`) y easing suave en tarjetas KPI, líneas de factura, totales calculados en tiempo real y recibos. | **COMPLETADO** | `sales-interactive-live-calc.png` |

### Verificación de Auditoría Playwright en Ventas

```
================ AUDIT SUMMARY ================
Total console/page errors: 0
Total overflow occurrences: 0
✅ ALL TESTS PASSED CLEANLY WITH ZERO OVERFLOW AND ZERO CONSOLE ERRORS!
```
- **12 rutas de ventas auditadas en 4 viewports** (1920×1080, 1366×768, 768×1024, 375×812).
- **24 capturas de evidencia generadas** en `audit/screenshots/post-sales-*.png`.

---

## 6. REDISEÑO EJECUTIVO: FACTURA DE VENTA Y COMPROBANTE FISCAL PDF

**Fecha:** 16 de Octubre, 2026  
**Alcance:** Generador PDF en backend (`server/src/pdf.js` - `salesDocPdf`) y vista previa en pantalla (`client/src/pages/Docs.tsx` / `client/src/styles.css`).

| ID | Módulo / Archivo | Severidad | Descripción del Hallazgo | Corrección Aplicada | Estado | Evidencias |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **FEAT-PDF-01** | `server/src/pdf.js` (`salesDocPdf`) | **Alta (Diseño)** | **Factura PDF con Estilo Anticuado:** La factura descargada presentaba una línea azul tosca de separación, textos flotantes sin contenedor para el NCF, tabla con cabecera pesada y totales desestructurados. | Se transformó el generador con diseño corporativo: caja fiscal con barra de acento y badge de estado (`PAGADA`/`PENDIENTE`/`ANULADA`), tarjetas simétricas para "FACTURADO A" y "DETALLES DEL DOCUMENTO", tabla con cabecera slate y bordes sutiles, badge de RNC oficial (`1-32-87806-1`), tarjeta financiera con barra de Total a pagar y contenedor de términos. | **COMPLETADO** | Antes: `media_1792160814750_e82f2353.png`<br>Después: `/tmp/final-redesigned-invoice.png` |
| **BUG-PDF-02** | `server/src/pdf.js` | **Baja** | **Envoltura de Texto en Encabezado de Columnas:** En columnas estrechas ("DESC."), el punto final se saltaba de línea, y valores de impuestos largos podían causar salto. | Se ajustaron anchos y paddings (`c.w - 8`), optimizando espacio para que tanto impuestos como descuentos encajen en una sola línea limpia. | **RESUELTO** | `/tmp/final-redesigned-invoice.png` |

---

## 7. MODERNIZACIÓN INTEGRAL: LANDING PAGE

**Fecha:** 16 de Octubre, 2026  
**Alcance:** Página de inicio pública (`client/src/pages/Landing.tsx`, `client/src/pages/landing.css`).

| ID | Módulo / Archivo | Viewports | Severidad | Descripción del Hallazgo | Corrección Aplicada | Estado | Evidencias |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **BUG-LANDING-01** | `Landing.tsx` (`Reveal`) | Todos | **Alta** | **Contenido Oculto/Invisible:** El componente `Reveal` con `opacity: 0` y `threshold: 0.12` causaba que secciones centrales enteras quedaran en blanco al cargar o en scrolls rápidos. | Se optimizó el IntersectionObserver con `threshold: 0.02` y `rootMargin: '100px'`, eliminando el espacio en blanco y garantizando visibilidad inmediata. | **RESUELTO** | Antes: `/tmp/landing-current.png`<br>Después: `/tmp/landing-new-full.png` |
| **FEAT-LANDING-02** | `Landing.tsx`, `landing.css` | Todos (Desktop, Tablet, Móvil) | **Mejora** | **Diseño de Landing Page Plano y Poco Atractivo:** La página carecía de elementos interactivos modernos, íconos y métricas de valor persuasivas. | Rediseño integral: navbar con glassmorphism, hero con badge dominicano y tipografía con gradiente, maqueta interactiva del tablero con KPIs y barras semanales, barra de métricas clave con íconos Lucide, calculadora interactiva de ROI con estimación de ahorro en RD$, showcase de 5 módulos con preview auténtico, tabla comparativa Antes vs Después y planes destacados con badge "MÁS ELEGIDO". | **COMPLETADO** | `/tmp/landing-new-hero.png`, `/tmp/landing-new-full.png`, `/tmp/landing-new-mobile.png` |
| **VERIF-LANDING-03** | Auditoría Playwright Landing | 1920px, 1366px, 768px, 375px | **Verificación** | Validación de desbordes horizontales y errores en consola. | 0 errores en consola, 0 desbordes horizontales en los 4 tamaños (`Overflow: false`). | **VERIFICADO** | Playwright test exitoso |
| **BUG-LANDING-04** | `Landing.tsx`, `landing.css` (`#precios`) | Todos | **Media** | **Desalineación en Tarjetas de Planes y Características Idénticas:** `Monto facturado por mes` y `RD$ 12,000,000` se partían en 2 líneas desalineando el divisor horizontal en el plan `Avanzado`, y los planes `Gratis`, `Básico` y `Avanzado` mostraban los mismos 3 ítems. | Se unificó la etiqueta a `Facturación mensual` con `white-space: nowrap` en `dt`/`dd`, se agregaron subtítulos descriptivos por plan y se definieron 5 beneficios progresivos diferenciados para cada código (`free`, `basic`, `pro`, `advanced`). | **RESUELTO** | `/tmp/landing-v2-pricing.png` |
| **BUG-LANDING-05** | `Landing.tsx`, `landing.css` (`.landing-header`) | Móvil / Tablet (`<= 860px`, `375px`) | **Alta** | **Pérdida de Acceso a "Iniciar sesión" y Navegación en Móvil:** En `<= 480px` se ocultaba `.landing-login` y en `<= 768px` se ocultaba `.landing-links` sin menú alternativo. | Se mantuvo `Iniciar sesión` visible en la barra móvil y se implementó un botón hamburguesa (`.landing-menu-btn`) con cajón desplegable (`.landing-mobile-drawer`) para navegar por todas las secciones y acciones de cuenta. | **RESUELTO** | `/tmp/landing-v2-mobile-top.png`, `/tmp/landing-v2-mobile-menu.png` |
| **BUG-LANDING-06** | `Landing.tsx`, `landing.css` (`.mock-dash`, `.mock-doc`, `.mock-list`) | Móvil (`375px`) y Desktop | **Baja** | **Saltos de Línea en Montos de Maquetas y Miniaturas Vacías en Inventario:** En 375px `RD$ 1,800.00` y `TOTAL A PAGAR` se partían en 2 líneas, y `.mock-thumb` en el módulo de Inventario aparecía vacío. | Se aplicó `white-space: nowrap` en `.mock-num-cell` y `.mock-grand-total`, apilado responsivo en `.mock-row-right` e íconos de producto (`Laptop`, `Droplets`, `Package`, `FileText`) dentro de `.mock-thumb`. | **RESUELTO** | `/tmp/landing-v2-inv.png`, `/tmp/landing-v2-mobile-doc.png` |
| **FEAT-LANDING-07** | `Landing.tsx`, `landing.css` (`.landing-corp-footer`, FAQ, Tabs) | Todos | **Mejora** | **Pie de Página Mínimo, Accesibilidad de Pestañas y Modern Web Guidance:** El cierre de página solo tenía 2 líneas legales; las pestañas carecían de navegación por flechas; los `<details>` de FAQ no eran exclusivos. | Se añadió un footer corporativo de 4 columnas sobre `<LegalFooter />`, navegación por teclado (`ArrowLeft`/`ArrowRight`) en `role="tablist"`, `fetchpriority="high"` en el logo LCP, acordeón nativo exclusivo (`name="faq-accordion"`) e `interpolate-size: allow-keywords`. | **COMPLETADO** | `/tmp/landing-v2-footer.png` |

---

## 8. REDISEÑO EJECUTIVO: TABLERO PRINCIPAL (DASHBOARD)

**Fecha:** 16 de Octubre, 2026  
**Alcance:** Tablero Principal (`/` — `client/src/pages/Dashboard.tsx`, `client/src/styles.css`).

| ID | Módulo / Archivo | Viewports | Severidad | Descripción del Hallazgo | Corrección Aplicada | Estado | Evidencias |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **FEAT-DASH-01** | `Dashboard.tsx`, `styles.css` | Todos | **Alta (Diseño)** | **Jerarquía Ejecutiva y Contexto Temporal Limitado:** El selector de período estaba dentro de la tarjeta de gráfico en lugar de comandar la vista superior, sin mostrar el rango de fechas explícito ni la cantidad de documentos emitidos. | Se diseñó la cabecera ejecutiva `.dash-exec-hero` con saludo contextual, badges de estado fiscal (`DGII 606/607 Activo`), menú rápido categorizado (`+ Crear operación`, `Terminal POS`) y barra global de período (`Hoy`, `Esta semana`, `Mes actual`, `Mes anterior`, `Últimos 30 días`, `Año actual`) con rango explícito (`01/10/2026 – 16/10/2026`) y navegación por teclado `ArrowLeft`/`ArrowRight`. | **COMPLETADO** | `/tmp/dash-new-desk.png` |
| **FEAT-DASH-02** | `Dashboard.tsx`, `styles.css` (`.dash-kpis-grid`) | Todos | **Mejora** | **KPIs sin Desglose Estructurado ni Animación de Montos:** Las 4 tarjetas principales mostraban el monto total sin barras de proporción visual ni `<AnimatedMoney>`. | Se rediseñaron las 4 tarjetas KPI con `<AnimatedMoney>`, barras de composición proporcional (`.dash-kpi-bar`) y sub-filas `.dash-kpi-breakdown` (`Venta neta` vs `ITBIS`, `Al día` vs `Vencido` con conteo singular/plural de documentos, `Cuentas de banco` vs `Efectivo en cajas`), alineadas en una sola línea horizontal y envueltas en contenedores `container-type: inline-size`. | **COMPLETADO** | `/tmp/dash-new-desk.png` |
| **FEAT-DASH-03** | `Dashboard.tsx`, `styles.css` (`.dash-analytics-grid`) | Todos | **Mejora** | **Falta de Comparativa Ingresos vs. Gastos y Salud Financiera:** El gráfico solo mostraba ventas diarias y la columna derecha tenía un resumen genérico sin utilidad operativa ni capital de trabajo. | Se implementó un gráfico dual conmutable (`Evolución del período` en área + `Ingresos vs. Gastos (6M)` en barras comparativas) con 4 cajas de métricas inferiores, acompañado del nuevo panel `Pulso Financiero del Mes` (barras comparativas Ventas netas vs Compras y gastos, Resultado operativo estimado, Cobertura de Liquidez / Capital de trabajo neto y accesos directos a `606`, `607`, `Estado de Resultados` y `Balance General`). | **COMPLETADO** | `/tmp/dash-new-desk.png`, `/tmp/dash-new-6m.png` |
| **BUG-DASH-04** | `Dashboard.tsx`, `styles.css` (`.dash-onboarding`, `.dash-ranked-list`) | Móvil (`375px`) y Desktop | **Media** | **Colisión de Botones en "Primeros pasos" en Móvil y Salto de Línea en Montos de Top Productos:** En 375px el título de `Primeros pasos` se comprimía a 1 palabra por línea junto a los botones, y en `Top productos` los montos `RD$` se partían en 2 líneas. | Se reestructuró `.dash-onboarding` con `.dash-onboarding-head` flexible, botones apilados limpiamente al 100% en móvil y grilla de pasos numerados, además de `white-space: nowrap` en `.dash-ranked-amount` y contenedores de tabla responsivos (`container-type: inline-size`, `overflow: auto`, `thead { position: sticky; inset-block-start: 0; }`). | **RESUELTO** | Antes: `/tmp/dash-current-mob.png`<br>Después: `/tmp/dash-new-mob.png` |

