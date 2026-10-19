# Auditoría de Interfaz y Experiencia de Usuario (UI/UX) — Devs_ERP

**Fecha:** 14 de octubre de 2026  
**Rama de trabajo:** `ui-pulido`  
**Objetivo:** Revisión integral, pulido estético, accesibilidad, responsividad móvil y análisis de brechas funcionales de **Devs_ERP** bajo las directrices de diseño *DevsDesign*.

---

## 1. Tabla de hallazgos por pantalla

| Pantalla | Problema encontrado | Severidad | Estado | Archivo afectado |
|---|---|:---:|:---:|---|
| **Facturas / Compras / Cotizaciones** (`DocView`) | Barra de acciones colapsaba en 3 filas horizontales debido a más de 10 botones visibles simultáneos en pantallas ≤ 1280 px. | **Alta** | **Corregido** | `client/src/pages/Docs.tsx`, `client/src/styles.css` |
| **Formulario de documentos** (`DocForm`) | Tabla de líneas producía desbordamiento horizontal a 1024 px (laptops pequeñas) e ilegible en teléfonos (375 px). | **Alta** | **Corregido** | `client/src/pages/DocForm.tsx`, `client/src/styles.css` |
| **Punto de Venta** (`POS`) | En pantallas táctiles y móviles (< 900 px), el carrito ocupaba la mitad horizontal o empujaba la grilla; nombres largos de productos se truncaban en 1 sola línea; botones con zona táctil menor a 44 px; falta de atajos de teclado y feedback visual inmediato al añadir ítems. | **Alta** | **Corregido** | `client/src/pages/Pos.tsx`, `client/src/styles.css` |
| **Toda la aplicación** (`format.money`) | Los montos negativos se formateaban con el signo de moneda antes del signo negativo (`RD$ -600.00`) en lugar de `-RD$ 600.00` o `(RD$ 600.00)`, violando la norma contable y de formato dominicano. | **Alta** | **Corregido** | `client/src/lib/format.ts` |
| **Sistema global de modales** (`ui.tsx`) | Al abrir un modal de confirmación sobre otro modal existente (ej. anulación o confirmación de borrado) y presionar `Escape`, se cerraban ambos modales a la vez. No había trampa de foco accesible ni restauración del foco al disparador. | **Alta** | **Corregido** | `client/src/components/ui.tsx` |
| **Historiales / e-CF / Envíos** (`Ecf.tsx`, `SendDoc.tsx`, `Pos.tsx`) | Múltiples pantallas mostraban marcas temporales en formato crudo UTC (`YYYY-MM-DD HH:MM:SS`) en lugar de hora local dominicana (GMT-4). | **Media** | **Corregido** | `client/src/lib/format.ts`, `client/src/components/Ecf.tsx`, `client/src/components/SendDoc.tsx`, `client/src/pages/Pos.tsx` |
| **Navegación Móvil** (`Layout.tsx`) | En pantallas móviles (< 900 px) el menú lateral se desplegaba sin telón de fondo (*backdrop*) semitransparente, requiriendo pulsar nuevamente el ícono de hamburguesa para cerrarlo y sin responder a `Escape`. | **Media** | **Corregido** | `client/src/components/Layout.tsx`, `client/src/styles.css` |
| **Configuración — Numeraciones** (`Settings.tsx`) | La plantilla de tipos de documento omitía el tipo `sales_debit_note`, mostrando claves crudas y no permitiendo configurar secuencias autorizadas para Notas de Débito (B03 / E33). | **Media** | **Corregido** | `client/src/pages/Settings.tsx` |
| **Entradas de diario** (`Accounting.tsx`) | En `EntryModal` y `EntryView`, la tabla de cuentas, débitos y créditos no contaba con contenedor con scroll horizontal (`table-wrap`), desbordando tarjetas en tablets. | **Media** | **Corregido** | `client/src/pages/Accounting.tsx` |
| **Inventario — Movimientos y Ajustes** (`Items.tsx`) | Tablas de detalle de kardex en `MovementsModal` y de líneas de ajuste en `Adjustments` no tenían envoltura responsive, causando ruptura del ancho modal en tabletas. | **Media** | **Corregido** | `client/src/pages/Items.tsx` |
| **Pagos y Recibos** (`Payments.tsx`) | Tabla de selección de facturas pendientes en `PaymentModal` y tabla de recibo en `PaymentView` carecían de `.table-wrap`. | **Media** | **Corregido** | `client/src/pages/Payments.tsx` |
| **Reportes Fiscales** (`TaxReports.tsx`) | Tablas resumen de impuestos y retenciones (`Tbl`) desbordaban las tarjetas en la vista de dos columnas en laptops de 1024 px. | **Baja** | **Corregido** | `client/src/pages/TaxReports.tsx` |
| **Bancos y Conciliación** (`Banks.tsx`) | La conciliación bancaria actual solo permite marcar transacciones individualmente como conciliadas (`is_reconciled`), sin permitir cerrar un período formal contra el saldo del extracto bancario. | **Alta** | **Pendiente (Requiere backend)** | `client/src/pages/Banks.tsx` |
| **Contactos** (`Contacts.tsx`) | No existe pestaña o botón para emitir un *Estado de Cuenta* consolidado del cliente con opción de enviarlo en PDF o por correo electrónico. | **Media** | **Pendiente (Función de negocio)** | `client/src/pages/Contacts.tsx` |
| **Catálogo de Ítems** (`Items.tsx`) | Falta soporte para cargar imágenes de productos y campos adicionales (ej. marca, modelo, ubicación física en almacén). | **Baja** | **Pendiente (Función de negocio)** | `client/src/pages/Items.tsx` |

---

## 2. Antes y después de los 6 problemas iniciales

### Problema 1: Barra de acciones saturada en la vista de documentos (`DocView`)
- **Antes:** Al visualizar una factura de venta emitida, la cabecera mostraba hasta 11 botones en línea: *Registrar cobro, Emitir, PDF, Enviar por correo, WhatsApp, Copiar enlace, Imprimir, Editar, Nota de crédito, Nota de débito, Aplicar anticipo, Anular, Eliminar*. En pantallas de escritorio de 1280 px y laptops de 1024 px la cabecera se rompía en 3 filas asimétricas, empujando el documento hacia abajo y desalineando los títulos.
- **Después:** Se rediseñó la barra de herramientas aplicando jerarquía visual clara:
  - **Acción principal visible:** Botón primario prominente (*Registrar cobro* o *Emitir comprobante e-CF*).
  - **Acciones directas (2 a 3):** Botones secundarios rápidos para *Descargar PDF*, *Enviar por correo* y *Compartir por WhatsApp*.
  - **Menú "Más acciones":** Un menú desplegable accesible mediante teclado y clic que agrupa las acciones secundarias y administrativas (*Imprimir*, *Copiar enlace de consulta*, *Editar documento*, *Crear nota de crédito*, *Crear nota de débito*, *Aplicar anticipo de cliente*, *Anular* y *Eliminar* con confirmación visual).
  - El botón *Aplicar anticipo* fue integrado armónicamente dentro del menú desplegable cuando hay saldo pendiente y el cliente dispone de anticipos disponibles.

### Problema 2: Experiencia y adaptabilidad del Punto de Venta (`POS`)
- **Antes:**
  - Los nombres largos de productos en el carrito se truncaban agresivamente a una sola línea (`"Mouse inalámbrico ergonó…"`), dificultando la lectura de variantes (ej. colores o tamaños).
  - En pantallas medianas y móviles (< 900 px), la columna del carrito comprimía el catálogo o se desbordaba horizontalmente.
  - Los botones de incremento/decremento de cantidades y botones de cobro rápido tenían alturas reducidas (< 34 px), propensas a errores de pulsación táctil.
  - Al escanear o tocar un producto no había confirmación visual instantánea.
- **Después:**
  - El carrito permite 2 líneas completas para nombres de productos (`-webkit-line-clamp: 2`).
  - En pantallas < 900 px (tablets y móviles), el carrito se convierte en un **panel inferior fijo y plegable tipo cajón (*bottom drawer*)**, con cabecera fija que siempre exhibe la cantidad de ítems, el gran total a pagar y el botón "Cobrar" visible en todo momento. Al tocar la cabecera o el botón de expansión, el carrito se despliega sobre un telón difuminado.
  - Se elevaron las zonas táctiles de botones (`.pos-qty button`, `.pos-line button`, selectores y chips de denominaciones de pago rápido) a una altura mínima de **44 px**.
  - Se incorporó un efecto visual sutil de resaltado (`.highlight-add`, destello de 0.5 s con fondo `--brand-50`) que confirma inmediatamente la adición o incremento de cantidad de un producto.
  - Se añadieron atajos de teclado operativos: **F2** enfoca directamente el lector de código de barras / buscador y **F4** abre el modal de cobro inmediato.

### Problema 3: Formato incorrecto de montos negativos
- **Antes:** Valores contables negativos (ej. saldo a favor, notas de crédito, descuentos o balance en rojo) se imprimían como `RD$ -600.00`.
- **Después:** En `client/src/lib/format.ts`, la función centralizada `money()` formatea los números negativos como `-RD$ 600.00`, manteniendo el estándar dominicano y evitando artefactos cuando el valor absoluto es menor a medio centavo (`abs < 0.005` retorna `RD$ 0.00`).

### Problema 4: Cierre en cascada de modales anidados y trampa de foco
- **Antes:** Si un usuario estaba en un modal (por ejemplo, *Cobrar factura*) y realizaba una acción que abría un diálogo de confirmación secundario (invocado mediante `useConfirm()`), presionar la tecla `Escape` cerraba ambos modales simultáneamente, descartando datos ingresados. Adicionalmente, el foco se perdía en el DOM.
- **Después:**
  - Se implementó una **pila centralizada de modales (*modalStack*)** en `client/src/components/ui.tsx`. Al presionar `Escape`, únicamente se despacha el evento de cierre al modal que se encuentra en la cima de la pila.
  - Se incorporó **trampa de foco accesible (*focus trap*)**: al navegar con `Tab` o `Shift+Tab`, el cursor cicla estrictamente entre los elementos interactivos del modal activo.
  - Al desmontarse el modal, el foco se restaura automáticamente al elemento interactivo que lo disparó en la vista principal.

### Problema 5: Horas almacenadas en UTC mostradas sin conversión local
- **Antes:** Fechas y horas de auditoría, bitácora de eventos e-CF (`created_at`), recepción de correos y aperturas de turnos en POS se renderizaban directamente en UTC o mediante formateadores dispares.
- **Después:**
  - Se crearon en `client/src/lib/format.ts` los helpers universales `parseUtc()`, `hhmm()` y `fdatetime()`, garantizando la conversión limpia a la zona horaria de República Dominicana (AST / GMT-4) y formato `dd/mm/aaaa, hh:mm a. m./p. m.`.
  - Se actualizaron de forma consistente los componentes `Ecf.tsx`, `SendDoc.tsx` y `Pos.tsx`.

### Problema 6: Desbordamiento horizontal en el formulario de líneas (`DocForm`)
- **Antes:** La tabla de líneas de facturas y cotizaciones cuenta con 8 columnas (*Ítem, Descripción, Cantidad, Precio, Descuento, Impuesto, Total, Acciones*). En pantallas de 1024 px la tabla generaba scroll horizontal en la página y ocultaba el botón de eliminar línea; en 375 px resultaba inutilizable.
- **Después:**
  - **En laptops y pantallas medianas (≤ 1120 px / 1024 px):** Modo compacto inteligente en el que el selector de impuestos (`TaxPicker`) se posiciona directamente debajo del campo de descripción, eliminando la columna fija de 130 px y permitiendo que la tabla encaje perfectamente en el contenedor sin scroll.
  - **En móviles (≤ 640 px):** La tabla tradicional se reemplaza de forma responsiva por **tarjetas por línea (`.doc-line-card`)**. Cada tarjeta presenta el selector de producto en la cabecera, la descripción en ancho completo, una cuadrícula de 3 columnas para *Cantidad*, *Precio* y *Descuento %*, y un pie de tarjeta con el selector de impuestos y el subtotal calculado en tiempo real.

---

## 3. Funciones faltantes (Perspectiva PyME Dominicana)

Evaluación realizada comparando las necesidades cotidianas de tres perfiles de usuario en comercios dominicanos: **el Comercio / Administrador**, **el Contador** y **el Cajero**. Se toma como base el archivo `ROADMAP.md` del proyecto, **resaltando los nuevos vacíos identificados durante esta auditoría**:

```
Leyenda:
[Existente en ROADMAP] — Ya identificado en la hoja de ruta previa.
[NUEVO HALLAZGO] — Brecha crítica identificada en esta auditoría de UI y flujos.
```

### Para el Cajero y Comercio Diario (Punto de Venta e Ingresos)
1. **Turno de caja con desglose de billetes y monedas [NUEVO HALLAZGO]:**
   - *Situación:* El POS actual permite registrar monto inicial y saldo final general. En el comercio dominicano, el arqueo de caja de cambio de turno requiere contar billetes (RD$ 2,000, 1,000, 500, 200, 100, 50) y monedas (RD$ 25, 10, 5, 1) para certificar sobrantes o faltantes en el comprobante de cierre.
   - *Prioridad:* **Alta**.
2. **Impresión térmica directa a ticketera de 80 mm y apertura de gaveta de dinero [NUEVO HALLAZGO]:**
   - *Situación:* La app abre el cuadro de impresión estándar del navegador (`window.print()`). Hace falta un formato de ticket optimizado para tiras de 80 mm/58 mm sin encabezados de navegador (URL, fecha), y comando ESC/POS para abrir la gaveta de efectivo conectada a la impresora.
   - *Prioridad:* **Alta**.
3. **Múltiples métodos de pago en una sola venta POS [Existente en ROADMAP]:**
   - *Situación:* Es habitual pagar una parte en efectivo y el resto con tarjeta de débito o transferencia bancaria.
   - *Prioridad:* **Alta**.
4. **Resumen de Facturas de Consumo Electrónicas (RFCE / E32) [Existente en ROADMAP]:**
   - *Situación:* Para ventas a consumidor final menores a RD$ 250,000, la normativa de facturación electrónica permite enviar un resumen agrupado diario a la DGII en lugar de emitir cada e-CF individualmente en tiempo real.
   - *Prioridad:* **Media**.

### Para el Contador Dominicano (Libros, Impuestos y Conciliación)
5. **Conciliación bancaria asistida con importación de extractos (OFX / Excel) [Existente en ROADMAP + Ampliado]:**
   - *Situación:* La importación de archivos de movimientos bancarios puede facilitarse con y realizar casamiento automático (*matching*) contra los cobros y pagos registrados en el sistema, mostrando saldo del extracto vs. saldo en libros y diferencia.
   - *Prioridad:* **Alta**.
6. **Reporte de Estado de Cuenta por Cliente y Proveedor con envejecimiento de saldos [NUEVO HALLAZGO]:**
   - *Situación:* Aunque existen los reportes de CxC y CxP, falta el estado de cuenta individual con rango de fechas y antigüedad de la deuda (corriente, 30, 60, 90, 120+ días), listo para descargar en PDF o enviar por correo con un clic.
   - *Prioridad:* **Alta**.
7. **Auxiliar de cuentas y Balanza de comprobación agrupada por tercero (RNC/Cédula) [Existente en ROADMAP]:**
   - *Situación:* Para auditorías y preparación del anexo de retenciones, el contador necesita ver los movimientos contables agrupados por suplidor o cliente.
   - *Prioridad:* **Media**.
8. **Control y bloqueo de períodos contables cerrados [Existente en ROADMAP]:**
   - *Situación:* Evita que un usuario modifique o registre documentos con fecha de meses fiscales ya declarados ante la DGII (606 / 607 presentados).
   - *Prioridad:* **Media**.
9. **Módulo de Activos Fijos y Depreciación mensual automática [Existente en ROADMAP]:**
   - *Situación:* Registro de mobiliario, equipos y vehículos con cálculo de depreciación bajo Categorías 1, 2 y 3 del Código Tributario Dominicano (Ley 11-92).
   - *Prioridad:* **Baja**.

### Para la Administración y Gestión
10. **Roles y permisos granulares de usuario [Existente en ROADMAP]:**
    - *Situación:* Actualmente solo existen roles `admin` y `user`. Se requiere segregar: *Cajero* (solo POS y apertura/cierre de su caja, sin ver costos ni contabilidad), *Vendedor* (crear cotizaciones y facturas sin anular), *Contador* (acceso a contabilidad, bancos e impuestos) y *Administrador*.
    - *Prioridad:* **Alta**.
11. **Importación y actualización masiva de ítems y listas de precios desde Excel [Existente en ROADMAP]:**
    - *Situación:* Comercios con inventarios de ferretería, repuestos o farmacias de más de 1,000 ítems necesitan importar plantillas Excel para crear productos y actualizar precios por inflación de proveedores.
    - *Prioridad:* **Media**.
12. **Módulo de Gastos con Comprobante de Compras (NCF B11 / e-CF E41) asistido [NUEVO HALLAZGO]:**
    - *Situación:* Al registrar compras a personas físicas no registradas en DGII, el sistema debe emitir automáticamente el NCF B11 e incorporar la retención del 100% de ITBIS y el 10% / 2% de ISR según la categoría del servicio o bien, cargándolo al formato 606.
    - *Prioridad:* **Media**.

---

## 4. Problemas de Backend detectados durante las pruebas

Durante la verificación funcional de la interfaz con los datos de demostración, se detectaron los siguientes comportamientos en el backend (`server/`). Siguiendo las instrucciones, **no fueron modificados en el código** y se documentan aquí con sus pasos exactos de reproducción:

### Backend Issue 1: Los gastos menores (B13) y notas de crédito de compra no se reflejan en el total de gastos del Dashboard
- **Ubicación:** `server/src/routes/reports.js` (líneas 24–29).
- **Descripción:** La consulta SQL que calcula `expensesMonth` en la ruta `GET /reports/dashboard` únicamente suma documentos de compra donde `doc_type = 'bill'`. No incluye `doc_type = 'minor_expense'` (Gastos menores con NCF B13) ni resta las devoluciones a proveedores (`doc_type = 'debit_note'`).
- **Pasos para reproducir:**
  1. Registrar un gasto menor de RD$ 3,500 en *Compras → Gastos menores*.
  2. Ir al *Dashboard* de inicio.
  3. Observar que el cuadro de "Gastos del mes" no suma los RD$ 3,500 del comprobante B13.

### Backend Issue 2: Desorden cronológico en el historial de pagos de documentos con anticipos aplicados
- **Ubicación:** `server/src/routes/sales.js` (líneas 36–45) y `server/src/routes/purchases.js` (líneas 32–38).
- **Descripción:** En la función `loadDoc()`, los pagos ordinarios (`payment_allocations`) se consultan ordenados por fecha (`ORDER BY p.date`), pero posteriormente se hace un `d.payments.push(...)` con las aplicaciones de anticipo (`advance_applications`). Esto ocasiona que si una factura tiene un anticipo aplicado antes que un pago parcial posterior, el anticipo siempre aparezca al final de la lista en lugar de ordenado por fecha de aplicación.
- **Pasos para reproducir:**
  1. Emitir una factura el día 1 del mes.
  2. Aplicar un anticipo del día 2 del mes.
  3. Registrar un cobro en efectivo el día 5 del mes.
  4. Abrir la vista de la factura: la tabla de pagos muestra primero el pago del día 5 y al final el anticipo del día 2.

### Backend Issue 3: Inexistencia de validación de `doc_type` en plantillas de numeración (`number_templates`)
- **Ubicación:** `server/src/routes/catalog.js` (líneas 140–154).
- **Descripción:** El endpoint `POST /number-templates` permite guardar cualquier cadena arbitraria en el campo `doc_type` sin validar contra los tipos soportados por el motor de facturación (`invoice`, `credit_note`, `sales_debit_note`, `quote`, `order`, `remission`, `bill`, `minor_expense`, `purchase_order`, etc.).
- **Pasos para reproducir:**
  1. Enviar una petición `POST /api/number-templates` con `{ name: "Prueba", doc_type: "documento_inexistente", prefix: "B99" }`.
  2. El servidor responde con código `200/201 OK`, persistiendo una numeración huérfana que no puede ser enlazada a ningún flujo del ERP.

---

## 5. Resumen de verificación técnica

- **Compilación TypeScript (`client`):** Ejecutado `cd client && npx tsc -b`. Resultado: **0 errores**.
- **Pruebas unitarias y de integración (`server`):** Ejecutado `cd server && npm test`. Resultado: **2 suites pasadas, 0 fallas (100% éxito)**.
- **Rama:** `ui-pulido`. Todo el código y documentación se encuentra comprometido localmente en commits atómicos descriptivos sin alterar ramas productivas.
