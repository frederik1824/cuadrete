# POS — especificación y contrato de API (fase v2-pos)

Objetivo: punto de venta para comercios integrado con inventario, bancos y contabilidad,
reutilizando lo que ya existe (`createSalesDoc`, `createPayment`, `post()` del ledger, `addMovement`).

## Modelo de datos (server/src/db.js, con `CREATE TABLE IF NOT EXISTS` / `addColumn`)

- `pos_registers` (cajas): `id, company_id, name, warehouse_id, cash_account_id` (bank_accounts tipo caja),
  `card_account_id, transfer_account_id` (bank_accounts; si faltan se usa cash_account_id), `template_id`
  (numeración por defecto, normalmente B02 consumo), `default_contact_id` (contacto "Consumidor final", se crea si no existe),
  `active, created_at`.
- `pos_shifts` (turnos): `id, company_id, register_id, user_id, opened_at, opening_amount, closed_at, closed_by,
  expected_cash, counted_cash, difference, status ('open'|'closed'), notes`.
  Regla: un solo turno abierto por caja y por usuario.
- `pos_cash_moves` (ingresos/retiros de efectivo): `id, company_id, shift_id, type ('in'|'out'), amount, reason,
  bank_transaction_id, created_by, created_at`.
- `sales_docs.shift_id` (nueva columna) y `payments.shift_id` (nueva columna).
- `users.role` admite además `'cashier'`.

## Reglas de negocio

- **Venta**: crea una factura (`createSalesDoc`, tipo `invoice`, numeración de la caja o la elegida, almacén de la caja,
  `shift_id`) y un pago recibido por cada método (`cash` → cash_account, `card` → card_account, `transfer` → transfer_account)
  aplicado a esa factura. La suma de pagos debe cubrir el total (el POS no deja saldo a crédito). El efectivo entregado
  puede exceder: `change = cash_tendered - cash_applied`; en el pago solo se registra lo aplicado.
  Todo en una sola transacción. Inventario y asientos salen de los mecanismos existentes.
- **Devolución**: sobre una factura del POS, por líneas y cantidades (no más de lo vendido menos lo ya devuelto).
  Genera nota de crédito relacionada (repone inventario y asiento existente) y el reembolso sale de la caja del turno
  abierto (efectivo por defecto). Hoy `createSalesDoc` rechaza NC mayores al saldo pendiente; para facturas pagadas
  hay que resolver el reembolso de forma contablemente correcta (p. ej. NC + pago `out` de reembolso a cliente, o
  revertir parte del pago). Documentar la decisión en este archivo.
- **Ingreso/retiro de efectivo**: movimiento bancario (depósito/retiro) en la cuenta de caja con contrapartida contable
  razonable (p. ej. "Ingresos/Gastos varios" o una cuenta puente de caja); queda ligado al turno.
- **Cierre**: `expected_cash = opening_amount + efectivo cobrado − reembolsos en efectivo + ingresos − retiros`;
  `difference = counted_cash − expected_cash`. Si hay diferencia ≠ 0 se registra un asiento de faltante/sobrante de caja.
  Tras cerrar no se puede vender ni mover efectivo en ese turno.
- **Cajero** (`role='cashier'`): solo puede usar `/api/pos/*`, `/api/auth/*` y lecturas necesarias para el POS.
  Cualquier otra ruta → 403. Los administradores/usuarios pueden usar el POS también.
  Configurar cajas (`POST/PUT /api/pos/registers`) es solo para admin.

## API (todas bajo `/api/pos`, requieren sesión, filtran por `company_id`)

| Método y ruta | Cuerpo / query | Respuesta |
|---|---|---|
| `GET /registers` | — | `[{id,name,warehouse_id,warehouse_name,cash_account_id,cash_account_name,card_account_id,transfer_account_id,template_id,template_name,default_contact_id,default_contact_name,active,open_shift?:{id,user_name,opened_at}}]` |
| `POST /registers` · `PUT /registers/:id` | campos de la tabla | el registro |
| `GET /shifts/current` | — | turno abierto del usuario (forma de `GET /shifts/:id`) o `null` |
| `POST /shifts` | `{register_id, opening_amount}` | turno (201) |
| `GET /shifts` | `?register_id&from&to&status` | lista de turnos con `register_name,user_name,sales_total,sales_count` |
| `GET /shifts/:id` | — | `{...shift, register:{...}, user_name, totals:{sales_count, sales_total, by_method:{cash,card,transfer}, refunds_cash, refunds_total, cash_in, cash_out, expected_cash}, cash_moves:[...]}` |
| `POST /shifts/:id/close` | `{counted_cash, notes}` | turno cerrado (misma forma) |
| `POST /shifts/:id/cash-moves` | `{type:'in'\|'out', amount, reason}` | el movimiento (201) |
| `GET /contacts` | `?q=` | hasta 30 contactos cliente activos `{id,name,identification,id_type,default_template_id}`, búsqueda por nombre o identificación |
| `POST /contacts` | `{name, identification, id_type}` | contacto cliente creado (201); disponible para cajeros |
| `GET /catalog` | `?register_id` | `{categories:[{id,name}], items:[{id,name,reference,barcode,price,price_includes_tax,tax_ids:number[],tax_rate,category_id,quantity,track_inventory,allow_negative,unit}], templates:[{id,name,prefix,is_fiscal,is_default}]}` — solo ítems activos sin padres que tengan variantes (sí incluye variantes); plantillas activas de factura; precio base sin impuestos ni lista de precios; `tax_rate` suma los porcentajes de `tax_ids` |
| `GET /items/lookup` | `?code=` | ítem (misma forma) por `barcode` o `reference` exactos, 404 si no existe |
| `POST /sales` | `{shift_id, contact_id?, template_id?, lines:[{item_id, quantity, price, discount_pct?, tax_ids?}], payments:[{method:'cash'\|'card'\|'transfer', amount, reference?}], cash_tendered?, notes?}` | `{invoice_id, number, total, change}` (201) |
| `GET /shifts/:id/sales` | — | `[{id,number,date,created_at,contact_name,total,status,returned_total}]` |
| `GET /sales/:id/ticket` | — | `{company:{name,rnc,address,phone}, register_name, cashier_name, doc:{id,number,date,created_at,contact_name,contact_identification,subtotal,discount,tax,total,status,valid_until?}, lines:[{id,item_id,item_name,description,quantity,price,total,returned_quantity}], payments:[{method,amount}], change, ncf_type_label}` |
| `POST /returns` | `{invoice_id, shift_id, lines:[{line_id, quantity}], refund_method?:'cash'\|'card'\|'transfer', reason?}` | `{credit_note_id, number, total}` (201) |

Errores: `{error: "mensaje en español"}` con 400/403/404 como el resto del sistema.

## Decisiones

- Una devolución POS emite una nota de crédito relacionada que restituye existencias y su asiento normal reduce ventas y cuentas por cobrar. El reembolso se registra como pago saliente ligado a esa nota, debitando cuentas por cobrar y acreditando la cuenta de caja/tarjeta/transferencia. La excepción al límite de saldo de `createSalesDoc` solo se activa para este flujo POS; las notas de crédito normales conservan la validación existente.

## Funciones ampliadas (oct. 2026)

Todas exigidas en el servidor (no solo en pantalla). Rutas bajo `/api/pos`.

| Grupo | Qué hace | Rutas / notas |
|---|---|---|
| A. Ventas en espera, descuentos y supervisor | Pausar/recuperar ventas (F6/F7), descuento global y por línea, precio editable; límites con PIN de supervisor | `GET/POST /held`, `DELETE /held/:id`, `GET/PUT /settings`, `PUT /pin`, `POST /authorize`; token firmado de un solo propósito (10 min) |
| B. Cobros avanzados | Venta a crédito (límite del cliente, supervisor si se excede), crédito a favor (anticipos) como pago, crédito fiscal exige RNC/cédula, devoluciones con reembolso o crédito a favor | `GET /customers/:id/credit`, `POST /sales` (`credit`, `advance_amount`), `/api/returns` |
| C. Reportes y ticket | Reporte X (turno abierto) y Z (cerrado): ventas, descuentos, ticket promedio, métodos, crédito, devoluciones, efectivo esperado/contado, ventas por hora, más vendidos, autorizaciones; impresión 80 mm. Enviar el ticket por correo o WhatsApp desde la caja | `GET /shifts/:id/report`, `POST /sales/:id/email`, `POST /sales/:id/share` (el cajero solo puede con ventas de su turno) |
| D. Productos especiales | **Peso:** unidades kg/lb/gr/lt/gal/m/qq… (`fractional:1` en el catálogo) piden cantidad o monto. **Lista de precios:** la del cliente cambia el precio al elegirlo y no cuenta como "precio editado". **Promociones:** porcentaje o «lleva N paga M» por producto, categoría o todo; se aplican solas, vigencia por fechas, se usa la mejor (no se suman) y no cuentan como descuento manual. **Combos:** el catálogo muestra la disponibilidad según sus componentes; las variantes salen como productos individuales | `GET /promotions` (`?all=1` admin), `POST/PUT/DELETE /promotions`, `GET /price-lists/:id` |

Cálculo de promociones: `discount_pct` final = combinación de (descuento manual y global) con el % equivalente de la promoción; el servidor lo recalcula (`applyPromotions`), la pantalla usa el mismo cálculo para mostrar el total.

Pendiente: lectura de etiquetas de balanza con peso/precio embebido, anulación de venta desde el POS, propina, reportes por período (cajero/producto).
