# Fase 3 (rama v3-documentos) — documentos y cobro

Alcance: notas de débito en ventas, anticipos de clientes y proveedores, PDF de documentos, envío por correo y WhatsApp,
enlace público del documento.

## A. Notas de débito en ventas (backend: Codex)

- Nuevo `doc_type` en `sales_docs`: **`sales_debit_note`** (en compras ya existe `debit_note` = nota de crédito de proveedor; no confundir).
- Numeraciones: `ensureDefaults` crea para empresas existentes y nuevas `Nota de débito (B03)` (prefijo B03, fiscal) y,
  si e-CF está habilitado (igual que E31/E32/E34), `Nota de débito electrónica (E33)`.
- Siempre referencia una factura (`related_id`) del mismo cliente, no anulada ni borrador. Las líneas son libres (ítem o concepto,
  p. ej. intereses por mora, ajuste de precio) y **no mueven inventario**.
- Es un documento por cobrar propio: tiene `due_date`, `status` open/closed, `paid`/`balance`; se cobra con
  `POST /api/payments/in` igual que una factura (las asignaciones aceptan `doc_id` de facturas **y** notas de débito).
  `recalcSalesDoc` debe funcionar para ambas.
- Asiento: igual que una factura (Dr CxC; Cr ingresos e impuestos).
- Anular: permitido si no tiene pagos activos.
- Rutas: las genéricas de `routes/sales.js` (`GET/POST/PUT /api/sales/sales_debit_note[/:id]`, `/void`, `DELETE` solo borrador).
  `GET /api/sales/invoice/:id` devuelve además `debit_notes: [{id, number, date, total, status}]`.
  `loadDoc` de la nota devuelve `related_number` (NCF modificado), como las NC.
- Reportes: aparece en CxC (`/reports` de cuentas por cobrar y antigüedad) y en el 607 con el NCF modificado (revisar cómo
  se reportan las NC en `reports.js` y seguir el mismo patrón). ITBIS: suma como venta.
- e-CF E33: si la generación de XML en `routes/ecf.js` puede soportarlo con poco cambio (tipo 33 + `InformacionReferencia`
  con `NCFModificado`, `FechaNCFModificado`, `CodigoModificacion`), añadirlo; si no, documentar qué falta.

## B. Anticipos (backend: Codex)

- Cuentas de sistema nuevas (crear en `ensureLedger` para empresas existentes): `customer_advances` "Anticipos de clientes"
  (pasivo corriente) y `supplier_advances` "Anticipos a proveedores" (activo corriente).
- Registrar anticipo: `POST /api/payments/in` o `/out` con `{ advance: true, contact_id, account_id, amount, date, method, notes }`
  y sin `allocations`. Guarda `payments.kind='advance'` (columna nueva; el resto `NULL`/'normal').
  Asiento cliente: Dr banco / Cr anticipos de clientes. Proveedor: Dr anticipos a proveedores / Cr banco.
- Tabla `advance_applications (id, company_id, payment_id, sales_doc_id, purchase_doc_id, amount, date, created_by, created_at)`.
- `GET /api/advances/:direction?contact_id=&open=1` → `[{id (payment_id), number, date, contact_id, contact_name, account_name,
  amount, applied, available}]`.
- `POST /api/advances/:direction/:paymentId/apply` `{ date?, allocations: [{doc_id, amount}] }` → aplica a facturas / notas
  de débito abiertas (in) o facturas de proveedor (out) del mismo contacto; no exceder `available` ni el saldo del documento.
  Asiento por aplicación: cliente Dr anticipos de clientes / Cr CxC; proveedor Dr CxP / Cr anticipos a proveedores.
  Devuelve el anticipo actualizado.
- `DELETE /api/advances/applications/:id` deshace una aplicación (y su asiento) y recalcula el documento.
- `recalcSalesDoc` / `recalcPurchaseDoc` suman las aplicaciones al `paid`.
- Anular un anticipo solo si no tiene aplicaciones.
- `loadDoc` (ventas y compras) agrega las aplicaciones a la lista de pagos del documento (`payments` con `kind:'advance'`).
- `GET /api/payments/:dir/:id` de un anticipo incluye `applications: [...]` y `available`.

## C. PDF, correo, WhatsApp y enlace público (backend + frontend: Claude)

- `GET /api/sales/:type/:id/pdf` → PDF (pdfkit) con logo, colores y opciones de `print_settings`.
- Enlace público: `sales_docs.share_token` (aleatorio, se crea al pedirlo). `POST /api/sales/:type/:id/share` → `{ url }`.
  `GET /api/public/docs/:token(.pdf)` sin sesión → PDF.
- Correo: configuración SMTP por empresa en Configuración → Correo (`/api/mail-settings`), envío
  `POST /api/sales/:type/:id/email { to, cc, subject, message }` con el PDF adjunto; registro en `doc_events`.
- WhatsApp: botón que abre `https://wa.me/<tel>?text=` con el mensaje y el enlace público.

## Pruebas

`server/test/` con `node:test` (ver `pos.test.js`): crear, cobrar y anular nota de débito; anticipo de cliente aplicado
parcialmente a dos facturas y deshecho; anticipo de proveedor; asientos cuadrados; saldos de CxC/CxP correctos.

## Decisiones

- `sales_debit_note` referencia una factura de venta vigente del mismo cliente, se numera B03 o E33 y se contabiliza
  como una venta nueva. Sus líneas aceptan productos o conceptos, pero no generan movimientos de inventario.
- Los anticipos se guardan como pagos con `kind='advance'`; sus aplicaciones viven en `advance_applications` y cada una
  tiene un asiento independiente con referencia `advance_application`. Así, deshacer una aplicación permite regenerar
  el saldo del documento y borrar únicamente el asiento relacionado.
- La anulación de un anticipo exige deshacer todas sus aplicaciones. Una nota de débito con pagos o aplicaciones tampoco
  puede anularse; primero deben revertirse esos cobros.
- E33 usa el constructor XML compartido: el tipo se toma del NCF y genera `InformacionReferencia` con el NCF y fecha
  de la factura modificada y el código de modificación 3. La secuencia E33 se habilita junto con las demás secuencias e-CF.
