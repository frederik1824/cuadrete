# Auditoría visual CUÁDRATE vs. herramienta de referencia

**Fecha:** 16 de octubre de 2026  
**Tipo:** auditoría de solo lectura; no se hicieron cambios a componentes, servicios, base de datos ni datos de aplicación.

## Alcance y evidencia

El checkout estaba en `feature/cuadrate-simple-advanced`. Al iniciar, `git status` mostraba cambios pendientes en `client/src/components/Layout.tsx`, `client/src/pages/Pos.tsx`, `client/src/styles.css`, `client/tsconfig.tsbuildinfo`, `server/src/db.js`, `server/src/index.js`, `server/src/permissions.js` y `server/src/subscription.js`, además de archivos sin seguimiento en `.agents/`, `scratch/`, `client/src/components/NotificationsBell.tsx`, `server/src/routes/notifications.js`, `server/database.sqlite` y `skills-lock.json`. Se dejaron intactos. Este reporte es la única clase de entregable solicitada que se añadió.

No había pestañas disponibles para inspección. El acceso de la herramienta de navegador a Brave no fue aprobado y el permiso para abrir `http://localhost:5174` fue rechazado. No se intentó eludir esas decisiones ni se utilizaron credenciales, cookies o tokens. Por eso, **herramienta de referencia no se verificó en esta ejecución** y CUÁDRATE no se pudo inspeccionar en vivo.

Como evidencia visual secundaria, se revisaron capturas preexistentes de `client/e2e/screenshots/after/`, todas con resolución 1280×720 y fecha de archivo 14 de octubre. No se generaron capturas nuevas ni se consideran una sesión actual. En ellas, `02_dashboard.png`, `07_reports.png` y `09_settings.png` muestran contenido; `03_invoices.png` muestra “Página no encontrada”; `04_contacts.png` y `05_inventory.png` son prácticamente vacías. Se conservan en su ubicación original y no se copiaron ni editaron.

La revisión de código se limitó a `client/src/components/Layout.tsx`, `client/src/lib/auth.tsx`, `client/src/lib/permissions.ts`, `client/src/pages/{Dashboard,Contacts,Items,Payments,DocForm,Reports,Settings}.tsx` y `client/src/App.tsx`. Las conclusiones de código se distinguen de las observaciones visuales. No se realizaron pruebas con usuarios, mediciones de tiempo ni recorridos de interacción en vivo.

## Comparación y hallazgos

No hay comparación visual directa con herramienta de referencia: cualquier atributo de herramienta de referencia queda **NO VERIFICADO**. Los hallazgos siguientes describen CUÁDRATE a partir del código o de las capturas antiguas.

| ID | Módulo / ruta | Evidencia disponible | Hallazgo e impacto | Recomendación original para CUÁDRATE | Prioridad / riesgo |
|---|---|---|---|---|---|
| UX-01 | Navegación / global | `Layout.tsx`: 4 secciones, 11 opciones principales definidas y hasta 28 enlaces secundarios en grupos; el filtrado real depende de permisos. Captura de dashboard | La estructura expone muchas rutas de funciones administrativas. Es difícil estimar lo que verá una cuenta específica sin sesión ni perfil. | Mantener la estructura avanzada; para Simple ofrecer tareas frecuentes agrupadas en Inicio, Vender, Clientes, Productos, Gastos y Caja, y un acceso explícito a “Más herramientas”. Reutilizar las rutas y verificar permisos existentes. | P1 / medio |
| UX-02 | Dashboard / `/` | `02_dashboard.png`; código de `Dashboard.tsx` | La captura organiza varios KPIs, comparación, gráficos y navegación en la misma vista. En 1280×720 el gráfico continúa debajo del pliegue. No se midió scroll ni densidad actual. | En Simple priorizar ventas, cobros pendientes, gastos, stock bajo y caja; trasladar desgloses y gráficos secundarios a secciones “Ver detalle”. Asegurar que cada cifra conserve la definición y el origen de datos. | P1 / medio |
| UX-03 | Alta de cliente / `/contactos` | Código `Contacts.tsx`; captura `04_contacts.png` vacía | El modal contempla tipo y número de identificación, correo, dos teléfonos, celular, dirección, provincia, plazo, crédito, comprobante, lista de precios y notas. Mostrar todo de una vez puede aumentar carga para un alta básica. | Primer bloque: nombre y tipo de relación; datos de contacto en bloque básico. Identificación y campos fiscales se muestran según el flujo/documento; crédito, comprobante, lista y notas bajo “Más detalles”. No ocultar validaciones fiscales aplicables. | P1 / medio |
| UX-04 | Alta de producto / `/inventario/items` | Código `Items.tsx`; captura `05_inventory.png` vacía | Un formulario permite producto/servicio/combos, impuestos, precios, costo, unidad, categoría, código de barra, descripción, imagen, variantes, inventario, negativos, stock inicial y ubicaciones. Tiene capacidades amplias, pero el primer uso puede resultar intimidante. | Flujo inicial de producto con nombre, precio e inventario; detalles opcionales bajo demanda. Adaptar campos al tipo elegido y mantener costos, impuestos y movimientos existentes. | P1 / medio |
| UX-05 | Venta / `/ingresos/facturas/nueva` y `/punto-de-venta` | Rutas en `App.tsx`; `Pos.tsx` extenso | Coexisten el flujo de documento y el POS. No se pudo observar qué ruta se presenta primero, la interacción, el número real de pasos ni el rol de los botones. | Dar dos entradas descriptivas (“Venta rápida” y “Crear factura”) solo si reflejan diferencias reales; guiar por cliente, ítems, cantidades, pago y documento permitido. Medir pasos en navegador antes de implementar. | P0 por validar / alto |
| UX-06 | Gastos y compras / `/gastos/*` | `Payments.tsx`, `DocForm.tsx`, rutas en `App.tsx` | El pago de salida distingue pago a facturas de proveedor y gasto directo por categoría; el formulario solicita cuenta, fecha, método, categoría/monto u obligaciones relacionadas. Es un modelo útil pero emplea lenguaje administrativo. | Llamar la acción “Registrar gasto” en la experiencia sencilla y presentar categoría, concepto, monto, fecha y forma de pago primero. Mantener el vínculo a facturas y cuenta cuando corresponda. | P1 / medio |
| UX-07 | Listado de contactos e ítems | `Contacts.tsx`, `Items.tsx`; capturas respectivas no válidas | El listado de contactos define 6 columnas y el catálogo 7, incluyendo importes, identificación, impuestos, costo y acciones. No se confirmó el comportamiento responsive. | En ancho estrecho mostrar nombre/estado/importe principal y poner acciones secundarias en menú por fila; conservar columnas ordenables y exportaciones disponibles en escritorio. | P2 / medio |
| UX-08 | Reportes / `/reportes` | `07_reports.png`, `Reports.tsx` | La captura combina cuatro KPIs, gráfico comparativo y catálogo de reportes; hay una acción “Ocultar gráfico”. El tablero de reportes puede parecer denso a usuarios nuevos. | Mantener un resumen orientado a decisiones y revelar filtros/gráficos con controles claramente nombrados. Señalar que ganancias, si aparecen, son estimadas cuando no equivalen a utilidad contable. | P2 / bajo |
| UX-09 | Configuración / `/configuracion` | `09_settings.png`, `Settings.tsx` | La pantalla agrupa capacidades de empresa, NCF, impresión, fiscalidad, contabilidad e inventario. La captura ya muestra bloques temáticos, pero solo el primer tramo. | Dejar visibles primero empresa, usuarios y configuración básica; reunir configuración fiscal y contable en grupos inequívocos, sin inferir obligaciones por el modo de experiencia. | P2 / medio |
| UX-10 | Capturas E2E | `client/e2e/screenshots/after/` | Dos rutas guardadas no son evidencia utilizable de su pantalla: facturas termina en 404 y contactos/inventario están vacías. | Corregir setup/rutas de captura y esperar a que se resuelva la carga antes de guardar screenshot. Añadir comprobación de título/ruta y contenido visible a cada captura. | P0 para confiabilidad de QA / bajo |
| UX-11 | Modo Simple / Advanced | `auth.tsx`, `App.tsx`, `Layout.tsx`, `permissions.ts`; búsqueda estática | El tipo `Company` no incluye experiencia, el contexto de autenticación no expone un modo y el menú global define la navegación avanzada filtrada por permisos. No se encontró selector ni onboarding de modos en estos archivos revisados. | Confirmar la implementación que se pretende auditar con ejecución y búsqueda completa. Si falta, tratarlo como trabajo de producto separado: preferencia por empresa, experimento fiscal y permisos independientes. | P0 para auditoría específica / alto |

## Densidad, navegación y carga cognitiva

El código define cuatro dominios de navegación y once opciones principales antes del filtrado por permisos. Los grupos de ventas, compras, inventario y contabilidad declaran 28 enlaces secundarios en total. Esto es un recuento del registro de navegación, **no** un conteo de elementos visibles en una sesión autenticada. El botón “Nuevo” contiene accesos de ventas, egresos, catálogo y contabilidad.

El tablero muestra KPIs de facturación/cartera, gráficos y bloques analíticos. El registro de cliente y el catálogo de ítems admiten muchos atributos, aunque varios solo aparecen con condiciones (por ejemplo, lista de precios, variantes o cantidades de inventario). Para reducir carga sin perder descubribilidad, conviene ofrecer valores iniciales, nombrar acciones por resultado y usar divulgación progresiva reversible.

## Tareas de comerciante: estado de evaluación

| Tarea | Estado | Evidencia faltante |
|---|---|---|
| Encontrar e iniciar primera venta | No verificada en ejecución | Sesión y recorrido real hasta confirmar venta de prueba |
| Consultar ventas / cobros | Parcial, solo estructura de código | Vista en ejecución y datos no sensibles |
| Crear cliente | Parcial, formulario revisado en código | Modal, campos condicionados y errores en navegador |
| Crear producto y ajustar stock | Parcial, formulario revisado en código | Modal, acciones, estados vacíos y responsive |
| Registrar gasto / compra | Parcial, formulario revisado en código | Flujo de extremo a extremo y textos de confirmación |
| Comprender reporte | Parcial, una captura antigua | Interacción de filtros y explicación de cifras |

No se afirma que una persona haya completado estas tareas ni se informan tiempos/porcentajes de mejora.

## Métricas de esta ejecución

- Opciones principales definidas en navegación: **11** (estático; la cifra visible cambia según permisos).
- Enlaces secundarios declarados: **28** (estático).
- Modos observados en runtime: **0**; la sesión no fue accesible.
- Módulos de CUÁDRATE con capturas antiguas visualmente útiles: **3** (dashboard, reportes, configuración).
- Capturas antiguas defectuosas entre las revisadas: **3** (facturas 404; contactos e inventario vacías).
- Sesiones herramienta de referencia accesibles y verificadas: **0**.
- Pruebas con usuarios, tiempos y métricas de interacción: **0**.

No se midieron tamaños de texto, contraste, pasos, acciones visibles ni campos en viewport; requieren DOM y sesión reales.

## No verificado

- Todas las páginas y flujos de herramienta de referencia.
- Estado actual del frontend y su URL en ejecución.
- Modo Simple y Modo Avanzado en runtime.
- Responsividad, teclado, foco, lectores de pantalla, carga, errores de consola y estados vacíos actuales.
- Crear cliente/producto, venta, factura, gasto y compra mediante interacción.
- Variantes de navegación por perfil de permisos.
- Datos de demo actualmente cargados.

## Próximo paso de auditoría

Repetir la inspección en una sesión autorizada de navegador, con cuentas de prueba aisladas para ambas plataformas, mismas dimensiones y rutas equivalentes. Capturar herramienta de referencia y CUÁDRATE sin datos sensibles y recorrer un escenario sin confirmar operaciones reales. Luego actualizar cada hallazgo con capturas actuales, dimensiones y evidencia de interacción.
