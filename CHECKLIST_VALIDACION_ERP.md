# CHECKLIST DE VALIDACIÓN Y CONTROL DE CALIDAD — DEVS_ERP
**Protocolo de Pruebas de Aceptación (UAT) y Certificación Funcional**  
**Versión:** 1.0 · Entorno de Pruebas y Certificación Continua

---

## 1. MÓDULO DE VENTAS Y FACTURACIÓN

- [ ] **CP-VEN-01: Creación de Factura con Crédito Fiscal (B01)**
  - Paso: Seleccionar cliente con RNC válido, tipo de NCF B01, agregar 2 productos gravados al 18%.
  - Resultado Esperado: El NCF se asigna correlativo, el subtotal e ITBIS se calculan con 2 decimales exactos, y el botón *"Guardar"* crea la factura con estado `open`.
- [ ] **CP-VEN-02: Creación de Factura a Consumidor Final (B02)**
  - Paso: Seleccionar cliente general/mostrador, tipo B02, monto RD$ 1,500.00.
  - Resultado Esperado: Se emite sin exigir RNC, se registra en el reporte 607 como venta a consumidor final.
- [ ] **CP-VEN-03: Cobro Inmediato al Facturar**
  - Paso: Activar la casilla de cobro inmediato, seleccionar cuenta *"Caja General"*, método de pago *"Efectivo"*, monto total.
  - Resultado Esperado: La factura queda con estado `closed` (Pagada), se crea el registro de pago asociado y el saldo de la caja aumenta inmediatamente.
- [ ] **CP-VEN-04: Nota de Crédito (B04) vinculada a Factura**
  - Paso: Desde el detalle de una factura abierta, hacer clic en *"Más acciones" → "Nota de crédito"*.
  - Resultado Esperado: Se precarga la factura original, se descuenta el saldo pendiente del cliente y se revierte el débito en la cuenta de ventas e ITBIS.
- [ ] **CP-VEN-05: Emisión de Cotización y Conversión a Factura**
  - Paso: Crear cotización `COT-XXXXXX`, luego presionar *"Convertir a factura"*.
  - Resultado Esperado: Se transfieren todos los ítems y precios a una nueva factura, y la cotización pasa a estado `closed`.
- [ ] **CP-VEN-06: Generación de PDF y Enlace Público**
  - Paso: Abrir la vista de factura y presionar *"Descargar PDF"* y *"Copiar enlace público"*.
  - Resultado Esperado: El PDF se genera con el logotipo oficial DevsDesign y los datos de la empresa; el enlace público abre la factura en una pestaña de incógnito sin solicitar inicio de sesión.

---

## 2. MÓDULO DE PUNTO DE VENTA (POS)

- [ ] **CP-POS-01: Apertura de Turno con Fondo Inicial**
  - Paso: Ingresar a `/pos`, seleccionar caja y registrar fondo de caja RD$ 5,000.00.
  - Resultado Esperado: El turno se abre con estado `open`, se registra la fecha/hora local y se habilita la pantalla de ventas.
- [ ] **CP-POS-02: Venta Rápida con Búsqueda de Productos**
  - Paso: Buscar producto por nombre o código de barra, agregarlo al carrito, modificar cantidad.
  - Resultado Esperado: El total se recalcula al instante sin recargar la pantalla; feedback visual verde al agregar producto.
- [ ] **CP-POS-03: Cobro Mixto (Efectivo + Tarjeta)**
  - Paso: Presionar *"Cobrar"*, ingresar RD$ 500.00 en efectivo y el restante con tarjeta de crédito.
  - Resultado Esperado: El sistema valida que la suma de pagos sea igual o mayor al total, calcula el cambio exacto si aplica y genera el comprobante fiscal.
- [ ] **CP-POS-04: Impresión de Ticket Térmico de 80 mm**
  - Paso: Confirmar la venta en POS.
  - Resultado Esperado: Se abre la vista previa de impresión con formato compacto de 80 mm, nombre de empresa, RNC, NCF, detalle de ítems, totales e impuestos desglosados.
- [ ] **CP-POS-05: Cierre de Turno y Arqueo Ciego**
  - Paso: Presionar *"Cerrar turno"*, ingresar el conteo físico de dinero en caja.
  - Resultado Esperado: El sistema compara el efectivo contado contra las ventas del sistema, calcula la diferencia (sobrante/faltante) y cierra el turno.

---

## 3. MÓDULO DE COMPRAS Y GASTOS

- [ ] **CP-COM-01: Registro de Factura de Proveedor con NCF**
  - Paso: Seleccionar proveedor, ingresar NCF del comprobante (`B01...`), fecha de emisión, fecha de vencimiento y conceptos de gasto.
  - Resultado Esperado: Se crea la cuenta por pagar a favor del proveedor y se añade automáticamente al reporte fiscal 606.
- [ ] **CP-COM-02: Aplicación de Retenciones Fiscales (ITBIS y Renta)**
  - Paso: En una factura de honorarios profesionales, aplicar retención de 10% ISR y 100% ITBIS.
  - Resultado Esperado: El total a pagar al proveedor se reduce por el monto retenido, y se acreditan las cuentas de pasivo de retenciones por pagar para la DGII.
- [ ] **CP-COM-03: Registro de Gasto Menor con NCF B11**
  - Paso: Crear compra informal seleccionando comprobante de gastos menores (B11).
  - Resultado Esperado: Se asigna la secuencia B11 correlativa, se registra el gasto contable y se incluye en la declaración 606.
- [ ] **CP-COM-04: Pago a Proveedor con Egreso Bancario**
  - Paso: Desde la factura de compra, presionar *"Pagar"*, seleccionar cuenta de banco de origen y monto.
  - Resultado Esperado: La factura disminuye su saldo por pagar y el saldo bancario se reduce por el valor transferido.

---

## 4. MÓDULO DE INVENTARIO Y ALMACENES

- [ ] **CP-INV-01: Creación de Ítem con Costo y Precio**
  - Paso: Crear producto con SKU, precio de venta RD$ 1,200.00, costo inicial RD$ 700.00 y stock inicial de 10 unidades en Almacén Principal.
  - Resultado Esperado: El kardex refleja 10 unidades disponibles y el balance contable de inventario se debita por RD$ 7,000.00.
- [ ] **CP-INV-02: Salida Automática por Facturación**
  - Paso: Vender 3 unidades del producto en una factura o en el POS.
  - Resultado Esperado: La existencia disminuye a 7 unidades; el costo de venta se debita y el inventario se acredita por RD$ 2,100.00.
- [ ] **CP-INV-03: Alertas de Stock Bajo**
  - Paso: Configurar stock mínimo en 8 unidades para el producto.
  - Resultado Esperado: Al quedar 7 unidades, el sistema marca el producto con alerta de stock insuficiente en el inventario.

---

## 5. MÓDULO DE CONTABILIDAD Y REPORTES FISCALES

- [ ] **CP-CON-01: Verificación de Partida Doble en Asientos Automáticos**
  - Paso: Consultar el Libro Diario (`/contabilidad/libro-diario`).
  - Resultado Esperado: Para cada asiento generado por facturas, compras o pagos, la suma de débitos es exactamente igual a la suma de créditos.
- [ ] **CP-CON-02: Entrada de Diario Manual**
  - Paso: Crear una entrada de diario con 2 líneas: Débito a Gastos de Publicidad y Crédito a Banco.
  - Resultado Esperado: Si los débitos no igualan a los créditos, el sistema bloquea el guardado; si cuadran, se publica en el libro mayor.
- [ ] **CP-CON-03: Generación del Reporte Fiscal 606 (Compras)**
  - Paso: Ingresar a `/reportes/fiscales?tipo=606`, seleccionar el mes auditado.
  - Resultado Esperado: Lista todas las facturas de proveedores y gastos menores con RNC/Cédula, NCF, monto facturado, ITBIS facturado, ITBIS retenido y tipo de gasto según norma DGII.
- [ ] **CP-CON-04: Generación del Reporte Fiscal 607 (Ventas)**
  - Paso: Ingresar a `/reportes/fiscales?tipo=607`, seleccionar el mes auditado.
  - Resultado Esperado: Lista todas las facturas de venta con NCF, RNC del cliente (o consumidor final), fecha de emisión, monto gravado, ITBIS facturado y forma de pago.

---

## 6. MÓDULO DE SEGURIDAD Y ROLES

- [ ] **CP-SEG-01: Acceso de Administrador**
  - Paso: Iniciar sesión con `admin@demo.com` o `demo@devs.do`.
  - Resultado Esperado: Acceso total a ventas, compras, bancos, catálogo, configuración de empresa y numeraciones.
- [ ] **CP-SEG-02: Restricción de Rol Cajero (Cashier)**
  - Paso: Iniciar sesión con un usuario con rol `cashier`.
  - Resultado Esperado: El cajero es redirigido automáticamente a la pantalla de Punto de Venta (`/pos`) y no puede acceder a reportes fiscales, contabilidad general ni configuraciones de empresa.
- [ ] **CP-SEG-03: Cierre de Sesión Seguro**
  - Paso: Hacer clic en el menú de usuario y seleccionar *"Cerrar sesión"*.
  - Resultado Esperado: El token de sesión se invalida en el backend y la aplicación redirige a `/login`.
