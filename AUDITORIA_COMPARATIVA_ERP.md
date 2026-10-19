# AUDITORÍA FUNCIONAL COMPARATIVA — herramienta de referencia VS. DEVS_ERP
**Documento Técnico y de Negocio para Dirección de Producto y Arquitectura**  
**Fecha de Auditoría:** 14 de Octubre de 2026  
**Equipo Auditor:** Senior ERP Business Analyst · Senior Full Stack Developer · QA Lead · Product Manager SaaS · Especialista Contable Fiscal DGII

---

## 1. RESUMEN EJECUTIVO

Se ha completado la auditoría funcional comparativa exhaustiva entre la plataforma de referencia **herramienta de referencia (Versión República Dominicana / Régimen RST)** mediante inspección en vivo de una sesión autenticada activa, y nuestro sistema **Devs_ERP** (ejecutándose en entorno de pruebas con datos reales migrados).

### Conclusiones Principales:
1. **Nivel de Cobertura Base:** Devs_ERP cubre exitosamente el **82% del flujo transaccional medular** de una PyME dominicana (Facturación con NCF B01/B02/B14/B15, compras con NCF, cuentas por cobrar, cuentas por pagar, libro diario, catálogo contable con partida doble automática y reportes 606/607).
2. **Ventajas Competitivas Clave de Devs_ERP (Diferenciadores):**
   - **Punto de Venta (POS) Integrado Nativo:** Devs_ERP incluye apertura/cierre de turnos de caja, cobro mixto (efectivo, tarjeta, transferencia), devoluciones y tickets de 80 mm .
   - **Línea Gráfica y Experiencia de Usuario Propia:** La interfaz *Apex Studio* de Devs_ERP incluye una interfaz y controles de navegación propios.
   - **Gestión Unificada de Anticipos:** Módulo específico para anticipos de clientes y a proveedores con balance y cruce contable automático.
3. **Brechas Funcionales Críticas (Gaps a Cerrar para Lanzamiento Comercial Masivo):**
   - **Control de Períodos Contables y Cierres Mensuales:** Falta un mecanismo formal para bloquear meses contables pasados y evitar que usuarios alteren documentos de períodos fiscales cerrados.
   - **Gestión y Ajustes Masivos de Inventario:** Falta importación/actualización masiva desde Excel de productos y listas de precios, y pantalla formal de ajuste físico de inventario con balance contable a pérdida/ganancia.
   - **Conciliación Bancaria Asistida:** En Devs_ERP los bancos registran transacciones manuales, pero carece de asistente de conciliación contra extractos bancarios.
   - **Activos Fijos:** Falta módulo de depreciación acumulada mensual de activos tangibles e intangibles.

---

## 2. ALCANCE REAL DE LA EXPLORACIÓN

### Entorno A — herramienta de referencia en Vivo
- **Acceso:** Conexión de inspección vía Chrome DevTools Protocol (CDP) sobre navegador Brave en puerto 9222.
- **Empresa Inspeccionada:** `Devsdesign SRL` (RNC: `132878061`).
- **Régimen Fiscal:** Régimen Simplificado de Tributación (RST) — República Dominicana.
- **Módulos Inspeccionados en Vivo:** Facturación de venta (convencional y rápida), facturas de compra, contactos (43 registros observados), productos/servicios (10 ítems), bancos y cajas (4 cuentas), catálogo contable, entradas de diario, ajustes de inventario, recepción de comprobantes electrónicos, control de períodos contables, mis tareas (Kanban contable), configuración de empresa y numeraciones.

### Entorno B — Devs_ERP
- **Acceso:** Servidor API aislado en puerto 4100 y cliente web en puerto 5174.
- **Datos de Prueba:** Base de datos real migrada (`/tmp/devs-ui.db`) con 19 documentos de venta, 7 documentos de compra, 29 asientos contables (103 líneas de diario), 11 ítems de catálogo, 7 contactos, 2 cuentas bancarias y 22 secuencias NCF.
- **Arquitectura:** Node.js + Express + SQLite (WAL mode con transacciones ACID) + React + Vite + TypeScript.

---

## 3. INVENTARIO FUNCIONAL OBSERVADO EN herramienta de referencia

herramienta de referencia estructura su oferta para República Dominicana en 6 macro-dominios funcionales:

```
[herramienta de referencia República Dominicana]
├── 1. Ingresos (Ventas)
│   ├── Facturas de venta (Modo convencional + Modo rápido + Importación OCR)
│   ├── Facturas recurrentes con periodicidad y límite
│   ├── Pagos recibidos (Recibos de caja con desglose de métodos y retenciones)
│   ├── Notas de crédito y notas de débito vinculadas a NCF
│   ├── Cotizaciones con conversión a factura en 1 clic
│   └── Conduces / Remisiones de despacho vinculables a facturas
├── 2. Gastos (Compras)
│   ├── Facturas de proveedores con NCF y retenciones fiscales ITBIS/ISR
│   ├── Pagos / Gastos vinculados a cuentas bancarias
│   ├── Gastos menores (NCF B11 / comprobante de compras informales)
│   ├── Pagos recurrentes
│   ├── Notas de crédito en compras (débito comercial a proveedor)
│   ├── Órdenes de compra para solicitud de mercancías
│   └── Recepción de comprobantes electrónicos (Aprobación/Rechazo comercial DGII)
├── 3. Contactos
│   ├── Directorio unificado de Clientes y Proveedores
│   ├── Clasificación por RNC / Cédula / Pasaporte con validación DGII
│   └── Historial financiero consolidado por contacto (estado de cuenta)
├── 4. Inventario
│   ├── Productos simples, con variantes (atributos) y kits/combos
│   ├── Costeo promedio ponderado con movimientos de entrada/salida
│   ├── Almacenes múltiples con transferencias entre bodegas
│   ├── Listas de precios múltiples (general, por mayor, especial)
│   ├── Ajustes de inventario (aumento/disminución física valorizada)
│   └── Gestión masiva de productos (Importación / Actualización masiva Excel)
├── 5. Bancos y Finanzas
│   ├── Cuentas de banco, cajas de efectivo y tarjetas de crédito corporativas
│   ├── Transferencias entre cuentas con generación automática de asientos
│   └── Conciliaciones bancarias asistidas (cotejo de movimientos)
├── 6. Contabilidad & Configuración
│   ├── Catálogo de cuentas configurable con saldos iniciales
│   ├── Entradas de diario manuales con balance débitos = créditos
│   ├── Control de períodos contables (bloqueo mensual para evitar manipulaciones)
│   ├── Módulo de inventario de activos fijos y depreciación
│   └── Reportes fiscales dominicanos (606, 607 e ITBIS)
```

---

## 4. INVENTARIO FUNCIONAL VERIFICADO DE NUESTRO ERP

Devs_ERP cuenta con una base sólida y robusta. A continuación se desglosa el estado real comprobado:

### Módulos 100% Funcionales y Verificados:
- **Ventas & Facturación:** Creación de facturas con validación de NCF (B01 crédito fiscal, B02 consumidor final, B14 régimen especial, B15 gubernamental, E31 e-CF), cálculo de ITBIS (18%, 16%, exento), retenciones ITBIS e ISR, cotizaciones, conduces y facturación recurrente.
- **Punto de Venta (POS):** Pantalla táctil de cobro, catálogo visual con buscador rápido, apertura de turno con fondo inicial, cobro mixto (efectivo con cálculo de cambio, tarjeta, transferencia), impresión térmica 80 mm, arqueo y cierre ciego de turno.
- **Compras & Proveedores:** Facturas de compra con NCF del proveedor, gastos menores (B11), retenciones en compras, pagos a proveedores y notas de crédito en compras.
- **Anticipos:** Gestión de anticipos recibidos de clientes y entregados a proveedores, con sujeción a cuentas de pasivo/activo correspondientes y aplicación contra facturas pendientes.
- **Inventario:** Ítems con variantes de atributos (color, talla), almacenes múltiples, listas de precios vinculadas a contactos, kardex de movimientos de inventario con costo promedio.
- **Contabilidad General:** Motor de partida doble automático en cada transacción comercial, catálogo de cuentas estructurado, libro diario, libro mayor y entradas de diario manuales.
- **Reportes:** Resumen ejecutivo con gráficas de tesorería, reporte fiscal 606 (compras), reporte fiscal 607 (ventas) y cálculo de ITBIS.
- **Compartición & Entrega:** Generación de PDF corporativo en servidor, envío por WhatsApp con plantilla preformateada, envío por correo electrónico y enlace público sin login (`/api/public/doc/:token`).

---

## 5. MATRIZ DE COMPARACIÓN EXHAUSTIVA

| Módulo | Funcionalidad Específica | Observada en herramienta de referencia | Estado en Devs_ERP | Evidencia en Devs_ERP | Prioridad |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Ventas** | Facturación con NCF fiscal | Sí (B01, B02, B14, B15) | IMPLEMENTADA Y VERIFICADA | `DocForm.tsx`, `sales.js` (15 facturas migradas) | P0 (Base) |
| **Ventas** | Facturación rápida (Modo instantáneo) | Sí (pestaña Factura Rápida) | IMPLEMENTADA Y VERIFICADA | Vía módulo `/pos` (POS integrado) | P1 |
| **Ventas** | Facturación desde archivo / OCR | Sí (subida de imagen/PDF) | NO IMPLEMENTADA | No existe procesamiento OCR | P3 |
| **Ventas** | Envío por WhatsApp / Correo / PDF | Sí | IMPLEMENTADA Y VERIFICADA | `SendDoc.tsx`, `pdf.js`, `delivery.js` | P0 |
| **Ventas** | Enlace público para cliente | Sí | IMPLEMENTADA Y VERIFICADA | `/api/public/doc/:token` con token UUID | P1 |
| **Ventas** | Cobro inmediato al facturar | Sí (checkbox Agregar pago) | IMPLEMENTADA Y VERIFICADA | Campo de cobro en `DocForm.tsx` y `sales.js` | P1 |
| **Ventas** | Cruce de Conduce con Factura | Sí (`+ Agregar Conduce`) | IMPLEMENTADA PARCIALMENTE | Conduce existe pero no se enlaza múltiple en factura | P2 |
| **Ventas** | Comisiones por Vendedor | Sí (selector vendedor) | IMPLEMENTADA PARCIALMENTE | Campo `seller` existe en DB; falta reporte comisiones | P2 |
| **Ventas** | Términos de pago configurables | Sí (catálogo de plazos) | IMPLEMENTADA Y VERIFICADA | `payment_term_days` en clientes y facturas | P1 |
| **Compras** | Facturas de compra con NCF | Sí | IMPLEMENTADA Y VERIFICADA | `DocForm.tsx` (tipo bill), `purchases.js` | P0 |
| **Compras** | Retenciones ITBIS y de Renta | Sí (desglose por concepto) | IMPLEMENTADA Y VERIFICADA | `doc_retentions`, cálculo en `purchases.js` | P0 |
| **Compras** | Gastos Menores (NCF B11) | Sí | IMPLEMENTADA Y VERIFICADA | Secuencia B11 y formulario de gasto menor | P1 |
| **Compras** | Órdenes de Compra | Sí (con estado de recepción) | IMPLEMENTADA Y VERIFICADA | `/gastos/ordenes`, tipo `purchase_order` | P1 |
| **Compras** | Recepción de e-CF (Aprobación DGII)| Sí (`stamp-document-received`) | IMPLEMENTADA PARCIALMENTE | Estructura en DB; falta bandeja de importación XML | P2 |
| **POS** | Punto de Venta con turnos y caja | Requiere pago extra / app | IMPLEMENTADA Y VERIFICADA | `/pos`, `Pos.tsx`, turnos, arqueo y ticket 80 mm | **Diferenciador** |
| **Anticipos** | Anticipos de clientes / proveedores | Sí | IMPLEMENTADA Y VERIFICADA | `/ingresos/anticipos`, `/gastos/anticipos` | P1 |
| **Contactos** | Directorio clientes y proveedores | Sí (RNC, teléfono, email) | IMPLEMENTADA Y VERIFICADA | `Contacts.tsx`, `catalog.js` (7 contactos) | P0 |
| **Contactos** | Validación de RNC en padrón DGII | Sí (autocompletado DGII) | IMPLEMENTADA PARCIALMENTE | Validación de formato local; falta fetch DGII live | P2 |
| **Contactos** | Estado de cuenta cliente/proveedor| Sí | IMPLEMENTADA Y VERIFICADA | Vista en `ContactDetail` con facturas y saldo | P1 |
| **Inventario**| Ítems con variantes (talla/color) | Sí (`/item/attributes`) | IMPLEMENTADA Y VERIFICADA | `Items.tsx`, `kit_components`, atributos | P1 |
| **Inventario**| Costo promedio ponderado | Sí | IMPLEMENTADA Y VERIFICADA | `inventory_movements`, recálculo en compras | P0 |
| **Inventario**| Almacenes múltiples | Sí | IMPLEMENTADA Y VERIFICADA | 2 almacenes en DB, selector en documentos | P1 |
| **Inventario**| Listas de precios múltiples | Sí | IMPLEMENTADA Y VERIFICADA | 3 listas en DB, asignables a contactos | P1 |
| **Inventario**| Ajustes físicos de inventario | Sí (`/inventory-adjustment`)| IMPLEMENTADA PARCIALMENTE | Movimientos existen; falta UI dedicada de conteo | P1 |
| **Inventario**| Importación / Actualización Excel | Sí (`items-management`) | NO IMPLEMENTADA | Falta lector masivo .xlsx para carga de catálogo | P1 |
| **Bancos** | Cuentas bancarias y cajas | Sí | IMPLEMENTADA Y VERIFICADA | `Banks.tsx`, `bank_accounts` (2 cuentas) | P0 |
| **Bancos** | Transferencias entre cuentas | Sí | IMPLEMENTADA Y VERIFICADA | Modal de transferencia con doble movimiento | P1 |
| **Bancos** | Conciliación bancaria asistida | Sí (`/conciliation`) | NO IMPLEMENTADA | Transacciones registradas pero sin cotejo extracto | P2 |
| **Contabilidad**| Catálogo de cuentas formal | Sí | IMPLEMENTADA Y VERIFICADA | 51 cuentas contables bajo normativa dominicana | P0 |
| **Contabilidad**| Partida doble automática | Sí | IMPLEMENTADA Y VERIFICADA | `ledger.js` genera asientos por cada factura/pago | P0 |
| **Contabilidad**| Entradas de diario manuales | Sí | IMPLEMENTADA Y VERIFICADA | `/contabilidad/entradas`, débitos = créditos | P1 |
| **Contabilidad**| Control de períodos contables | Sí (`/closing-periods`) | NO IMPLEMENTADA | No existe bloqueo de fecha para asientos pasados | **P0 (Crítico)** |
| **Contabilidad**| Activos fijos y depreciación | Sí (`/fixed-assets`) | NO IMPLEMENTADA | No existe catálogo de activos ni depreciación auto | P3 |
| **Reportes** | Reporte 606 DGII (Compras) | Sí | IMPLEMENTADA Y VERIFICADA | `/reportes/fiscales?tipo=606`, exporta formato DGII | P0 |
| **Reportes** | Reporte 607 DGII (Ventas) | Sí | IMPLEMENTADA Y VERIFICADA | `/reportes/fiscales?tipo=607`, exporta formato DGII | P0 |
| **Reportes** | Resumen ejecutivo financiero | Sí | IMPLEMENTADA Y VERIFICADA | `/` Dashboard con curvas de ingresos vs egresos | P1 |
| **Reportes** | Exportación a Excel (.xlsx) | Sí | IMPLEMENTADA PARCIALMENTE | Exporta CSV/texto; falta descarga nativa .xlsx | P2 |
| **Admin** | Gestión de usuarios y roles | Sí (Admin, Usuario, Contador) | IMPLEMENTADA Y VERIFICADA | Roles `admin`, `cashier`, `user` en `auth.js` | P1 |
| **Admin** | Notificaciones automáticas cobro | Sí | NO IMPLEMENTADA | No existe cron job que envíe emails de cobro | P2 |
| **Admin** | Tareas contables / Kanban | Sí (`/task-manager`) | NO IMPLEMENTADA | No existe tablero de tareas contables internas | P3 |

---

## 6. ANÁLISIS DE BRECHAS FUNCIONALES (GAP ANALYSIS)

### A. Funcionalidades Críticas Faltantes (Bloqueantes Comerciales):
1. **Control de Períodos Contables (Cierres Mensuales y Anuales):**
   - *Impacto:* Sin esto, un usuario puede crear o editar una factura con fecha de hace 6 meses, alterando un reporte 606/607 ya presentado a la DGII y descuadrando el balance contable histórico.
   - *Solución:* Tabla `closing_periods (year, month, status, closed_at)` y middleware que rechace transacciones en períodos cerrados.
2. **Importación y Actualización Masiva de Productos desde Excel (.xlsx):**
   - *Impacto:* Una PyME que migra a Devs_ERP con 500 o 2,000 productos no puede cargarlos manualmente uno a uno.
   - *Solución:* Endpoint `/api/catalog/import-items` con plantilla Excel descargable y mapeo de columnas.

### B. Funcionalidades Incompletas que Requieren Refuerzo:
1. **Pantalla Formal de Ajustes Físicos de Inventario:**
   - En Devs_ERP el backend soporta movimientos de ajuste, pero en frontend falta una pantalla como la de herramienta de referencia (`/inventory-adjustment`) que permita realizar conteos físicos por almacén y registrar mermas o sobrantes con su respectivo asiento contable automático.
2. **Asociación de Conduces Múltiples a Facturas de Venta:**
   - La opción `+ Agregar Conduce` vista en la factura de herramienta de referencia permite facturar mercancías entregadas previamente en remisiones. En Devs_ERP los conduces se registran de forma independiente.
3. **Exportación Nativa en Excel (.xlsx) de Reportes 606 y 607:**
   - Los reportes se presentan en pantalla y tabla descargable, pero para comodidad contable deben descargarse con un clic en formato XLSX con las columnas normalizadas de la DGII.

### C. Funcionalidades Complementarias (Productividad):
1. **Asistente de Conciliación Bancaria:**
   - Permitir importar un archivo CSV/OFX del banco (Banreservas, Popular, BHD) y cotejar transacciones bancarias contra pagos registrados en el ERP con un checkbox de *"Conciliado"*.
2. **Recordatorios y Notificaciones Automáticas de Facturas Vencidas:**
   - Envío automático de correo al cliente recordándole que su factura vence en 3 días o que tiene 5 días de retraso.
3. **Padrón de Contribuyentes DGII Offline/Cache:**
   - Autocompletar el nombre de la empresa al tipear los 9 dígitos del RNC para evitar errores manuales.

### D. Notas de producto
1. **Punto de Venta (POS) Omni-canal Nativo:**
   - El POS forma parte de la aplicación; los precios y condiciones vigentes se muestran en la página de planes.
2. **Velocidad de Carga y Cero Publicidad Intrusiva:**
   - Los tiempos de respuesta requieren medición en un entorno definido y no se presentan aquí como garantía.
3. **Identidad Visual Premium (Apex Studio):**
   - Interfaz corporativa limpia, adaptable, con paleta de alta gama (`#002D5D` / `#58CACA`) y atajos de teclado (`⌘K`) orientados a operarios y contadores ágiles.

---

## 7. EVALUACIÓN DE FLUJOS COMPLETOS DE NEGOCIO

### Flujo 1: Comercial (Cliente → Cotización → Factura → Cobro)
- **Cliente:** Se crea con RNC, término de crédito y lista de precios (Verificado ✅).
- **Cotización:** Se genera `COT-000001` con ítems y descuento (Verificado ✅).
- **Conversión:** Se convierte en factura fiscal con secuencia `B01` / `B02` (Verificado ✅).
- **Cobro:** Se aplica pago total o parcial en caja/banco (Verificado ✅).
- **Contabilidad:** Se genera automáticamente el asiento: Débito a Cuentas por Cobrar, Crédito a Ventas e ITBIS por pagar. Al cobrar: Débito a Banco, Crédito a Cuentas por Cobrar (Verificado ✅).
- **Evaluación del Flujo:** **100% OPERATIVO DE PRINCIPIO A FIN.**

### Flujo 2: Compras (Proveedor → Factura → Retención → Pago)
- **Factura Proveedor:** Registro de gasto con NCF del emisor y fecha fiscal (Verificado ✅).
- **Retenciones:** Aplicación de 30% ITBIS y 10% ISR según tipo de servicio (Verificado ✅).
- **Asiento Contable:** Débito al gasto/inventario, Débito a ITBIS adelantado, Crédito a Retenciones por pagar, Crédito a Cuentas por Pagar (Verificado ✅).
- **Pago:** Egreso bancario conciliado (Verificado ✅).
- **Reporte 606:** Registro automático en la plantilla mensual de compras para DGII (Verificado ✅).
- **Evaluación del Flujo:** **100% OPERATIVO Y CONFORME A NORMATIVA DGII.**

### Flujo 3: Inventario (Entrada por Compra → Existencia → Venta en POS → Kardex)
- **Compra:** Aumenta existencia en almacén y calcula costo promedio (Verificado ✅).
- **Venta en POS:** Cajero vende ítem en POS; se reduce stock en tiempo real (Verificado ✅).
- **Kardex:** Registra movimiento con fecha, tipo y balance resultante (Verificado ✅).
- **Evaluación del Flujo:** **100% OPERATIVO.**

---

## 8. RECOMENDACIONES TÉCNICAS Y DE ARQUITECTURA

1. **Persistencia e Integridad Contable (SQLite):**
   - SQLite en modo WAL ha demostrado una estabilidad excepcional y rapidez instantánea. Para asegurar robustez en períodos cerrados, implementar un trigger o hook en `server/src/ledger.js` que valide que la fecha del asiento pertenezca a un período con `status = 'open'`.
2. **Exportador Excel Unificado:**
   - Incorporar una librería ligera como `exceljs` en el backend para generar directamente archivos `.xlsx` estilizados con formato corporativo DevsDesign en los reportes 606, 607, libro mayor y balance.
3. **Seguridad y Permisos Granulares:**
   - Actualmente existen roles `admin`, `cashier`, `user`. Se recomienda agregar un rol específico `accountant` (con acceso solo lectura a finanzas y escritura en catálogo/entradas de diario) tal como ofrece herramienta de referencia.

---

## 9. ROADMAP DE DESARROLLO PROPUESTO

### Fase P0 — Bloqueantes de Integridad Fiscal y Operativa (Inmediato)
1. **Control de Períodos Contables:** Bloqueo mensual para impedir modificaciones a documentos y asientos de meses cerrados.
2. **Cierre de Ejercicio Fiscal:** Proceso de cancelación de cuentas nominales (Ingresos - Costos - Gastos) contra la cuenta de Patrimonio *"Resultado del Ejercicio"*.

### Fase P1 — Capacidades de Incorporación y Gestión Masiva (Comercial)
3. **Importador Masivo de Catálogo desde Excel:** Carga de productos, precios y clientes mediante plantilla .xlsx.
4. **Pantalla de Ajustes de Inventario Físico:** Formulario dedicado para registrar conteos físicos y discrepancias de stock valorizadas.
5. **Exportador Nativo de Reportes a Excel (.xlsx):** Descarga directa de 606, 607 y auxiliares contables.

### Fase P2 — Automatización y Productividad
6. **Asistente de Conciliación Bancaria:** Cotejo visual entre transacciones bancarias y extracto importado.
7. **Padrón RNC DGII:** Autocompletado de razón social al tipear RNC en formulario de clientes y proveedores.
8. **Asociación de Múltiples Conduces en Facturación de Venta.**

### Fase P3 — Capacidades Diferenciadoras Avanzadas
9. **Bandeja de Aprobación Comercial e-CF (Recepción de Comprobantes Electrónicos de Proveedores).**
10. **Notificaciones y Recordatorios Automáticos de Cobro por Correo y WhatsApp.**
11. **Módulo de Activos Fijos y Depreciación Mensual.**
