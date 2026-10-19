# Reportes faltantes — especificación

Origen: `ROADMAP.md` §2 (catálogo de reportes previsto para el producto). Hoy existen: ventas por cliente / por producto, CxC, CxP, valor de inventario, 606/607/608, IT-1, IR-17, ITBIS, impuestos y retenciones, cartas de retención, balance general, estado de resultados, balanza, libro diario y mayor. Faltan **14**, repartidos en cuatro familias que se trabajan **por separado y en paralelo**.

## 0. Cómo está armado (leer primero)

**Servidor.** `server/src/routes/reports.js` tiene los reportes actuales (ejemplos a imitar: `/sales-by-client`, `/receivables`, `/bank-flow`, helpers `range()`, `NET_SALES`). Los reportes nuevos van en archivos por familia ya creados y montados bajo `/api/reports` (módulo de permisos `reports`):

| Familia | Archivo servidor | Archivos cliente |
|---|---|---|
| A · Ventas | `server/src/routes/reports-sales.js` (`salesReports`) | `client/src/pages/reports/salesReports.ts` (+ componentes propios en `salesReports*.tsx` si hace falta) |
| B · Administrativos | `reports-admin.js` (`adminReports`) | `adminReports.ts` |
| C · Contables y financieros | `reports-ledger.js` (`ledgerReports`) | `ledgerReports.ts` |
| D · Para trabajar (exportes) | `reports-export.js` (`exportReports`) | `exportReports.ts` |

**Cliente.** `client/src/pages/Reports.tsx` dibuja los reportes de tabla a partir de una definición declarativa (`ReportDef` en `reports/types.ts`: título, descripción, grupo, endpoint, `dates`, columnas con `money/num/date/total`, `link`). El registro `reports/registry.ts` ya junta las cuatro familias. Un reporte que necesita su **propia pantalla** (selector de cliente/tercero/año, estado de cuenta, etc.) se exporta como componente en `<familia>CustomComponents` (clave de ruta → componente) y se anuncia en `<familia>CustomEntries` para que aparezca en el catálogo. **No edites `Reports.tsx`, `registry.ts`, `types.ts`, `reports-extra.js` ni `index.js`**: cada familia solo toca sus archivos.

Categorías de catálogo (`group`): `Ventas`, `Administrativos`, `Contables`, `Financieros`, `Fiscales`, `Para trabajar` (las dos últimas nuevas ya existen en `CATEGORIES`).

**Reglas comunes de datos** (iguales a las de los reportes existentes):
- Siempre filtrar por `req.cid`. Rango de fechas por `?from=&to=` con `range(req.query)` (por defecto, mes actual).
- Ventas netas: facturas (`invoice`) y notas de débito de venta (`sales_debit_note`) suman; notas de crédito (`credit_note`) restan. Excluir `status` `void` y `draft`. Compras: `bill` y `minor_expense` suman; `debit_note` (nota de crédito del proveedor) resta; excluir `void`.
- Importes con `round2`. Nunca devolver NaN/null en montos (usar `COALESCE`).
- Solo lectura: los reportes no modifican datos.
- Montos y fechas con los helpers de formato del cliente (`money`, `fdate`); sin estilos en línea nuevos; clases de `styles.css`/CSS propio con tokens (sin colores hexadecimales sueltos ni fondos oscuros).
- Toda pantalla nueva: campos con etiqueta accesible, botón **Imprimir** (`window.print()`) y **CSV** (`downloadText`/`toCSV` de `lib/format`), estados de carga/vacío/error como `TableReport`.

## 1. Familia A — Ventas

**A1 `ventas-generales`** · `GET /api/reports/sales-general?from&to&contact_id&seller` → una fila por documento de venta del período: `{id, date, type, number, ncf, contact_name, contact_identification, seller, subtotal, tax, total, paid, balance}` (importes con signo: NC negativas). Tabla, con `link` al documento, totales al pie.

**A2 `ventas-por-vendedor`** · `GET /api/reports/sales-by-seller?from&to` → una fila por vendedor (`sales_docs.seller`, texto libre; vacío = «Sin vendedor»): `{seller, docs, subtotal, tax, total, collected, average_ticket}` (`docs` = facturas; `collected` = cobrado de esas facturas; ordenado por `total` desc).

**A3 `ventas-por-almacen`** · `GET /api/reports/sales-by-warehouse?from&to` → por almacén (`sales_docs.warehouse_id`): `{warehouse, docs, units, subtotal, tax, total}` (`units` = suma de cantidades de líneas).

**A4 `estado-de-cuenta-cliente`** (pantalla propia) · `GET /api/reports/customer-statement?contact_id&from&to` → `{contact:{id,name,identification,email,phone}, from, to, opening_balance, rows:[{date,kind,number,description,charge,credit,balance}], totals:{charges,credits}, closing_balance}`. Saldo inicial = cargos − abonos con fecha < `from`. Cargos: facturas y notas de débito; abonos: pagos recibidos (cobros) aplicados, aplicaciones de anticipos y notas de crédito. Orden cronológico con saldo corrido. Pantalla: selector de cliente (el componente `Combo` de `components/ui`), rango de fechas, cabecera con datos del cliente y de la empresa, tabla, botones Imprimir/CSV; apta para impresión (`.no-print` en controles). Es el reporte que el contador y el cobrador envían al cliente.

## 2. Familia B — Administrativos

**B1 `ingresos-y-compras`** · `GET /api/reports/income-vs-purchases?from&to` → una fila por mes del rango: `{period:'2026-10', sales, purchases, difference}` (`sales` = ventas netas sin impuestos; `purchases` = compras y gastos sin impuestos; `difference` = ventas − compras). Con gráfico de barras si `hasChart` lo permite (opcional).

**B2 `transacciones`** · `GET /api/reports/transactions?from&to&type` → lista unificada de movimientos del negocio del período: `{date, type, label, number, contact_name, amount, status}`; tipos: `invoice`, `credit_note`, `sales_debit_note`, `bill`, `minor_expense`, `purchase_debit_note`, `payment_in`, `payment_out`. `amount` con signo según efecto (cobros +, pagos −); incluir anulados con `status:'void'` pero no sumarlos en totales. Filtro por tipo en la pantalla (tabla con selector; si hace falta pantalla propia, componente).

**B3 `compras`** · `GET /api/reports/purchases-general?from&to&contact_id` → por documento de compra: `{id, date, type, number, ncf, contact_name, contact_identification, subtotal, tax, total, paid, balance}` (notas de crédito del proveedor negativas), `link` al documento.

**B4 `reporte-anual`** (pantalla propia con selector de año) · `GET /api/reports/annual?year=2026` → 12 filas `{month:1..12, label, sales, purchases, itbis_sales, itbis_purchases, collected, paid, result}` + `totals`. `result` = ventas − compras sin impuestos; `collected`/`paid` = cobros y pagos efectivos del mes. Tabla con totales y gráfico de barras ventas vs compras (Recharts ya está en el proyecto).

## 3. Familia C — Contables y financieros (libro diario)

Fuente: `journal_entries` / `journal_lines` (`contact_id` por línea = tercero) y `accounts`. Excluir asientos de cierre si el reporte lo indica. Saldo de una cuenta según su naturaleza (débito − crédito; presentar con el signo natural del tipo de cuenta como lo hace `TrialBalance` en `Accounting.tsx`; **leer ese componente y reusar su criterio**).

**C1 `flujo-de-caja`** (grupo **Financieros**) · `GET /api/reports/cash-flow?from&to&account_id` → por mes del rango: `{period, opening, collections, other_income, supplier_payments, expenses, other_outflows, net, closing}` calculado desde `bank_transactions` (cuentas de banco/caja; `account_id` opcional) clasificando por `ref_type`: `payment_in` = cobros; `payment_out` con documentos = pagos a proveedores, con categorías = gastos; `manual`/`transfer`/depósitos = otros. `opening` = saldo inicial de las cuentas + movimientos previos al período; `closing = opening + net`. Gráfico opcional.

**C2 `auxiliar-por-tercero`** (pantalla propia) · `GET /api/reports/ledger-by-third-party?contact_id&account_id&from&to` → `{contact, opening_balance, rows:[{date,entry_number,description,account_code,account_name,debit,credit,balance}], totals, closing_balance}`: todas las líneas del libro diario donde `journal_lines.contact_id` = tercero (cuenta opcional). Selector de tercero (clientes y proveedores) y de cuenta.

**C3 `movimientos-por-tercero`** · `GET /api/reports/movements-by-third-party?from&to&account_id` → una fila por tercero: `{contact_id, name, identification, debit, credit, balance}` en el período (opcionalmente solo una cuenta). `link` al auxiliar del tercero (`/reportes/auxiliar-por-tercero?contact_id=...`: la pantalla C2 debe leer `contact_id` de la URL).

**C4 `balanza-por-tercero`** · `GET /api/reports/trial-balance-by-third-party?from&to` → por tercero y cuenta: `{contact_id, name, account_code, account_name, opening, debit, credit, closing}`; totales al pie (débitos = créditos del período).

## 4. Familia D — Para trabajar

**D1 `exportar-facturas`** (pantalla propia) · `GET /api/reports/export/invoices?from&to&status&contact_id` → **CSV con BOM UTF-8** (como el exportador 606/607 de `reports.js`, `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment`) con una fila por factura: número, NCF/e-CF, fecha, vencimiento, cliente, RNC/cédula, vendedor, condición (contado/crédito), subtotal, descuento, ITBIS, otros impuestos, total, retenciones, cobrado, saldo, estado, almacén. Pantalla: filtros + vista previa de conteo/total y botón de descarga (descarga autenticada con `fetch` + Authorization, ver `SendDoc.tsx` `downloadPdf` como modelo). Escapar comillas y saltos de línea; separador `,`.

**D2 `informe-contador`** (pantalla propia) · `GET /api/reports/accountant-summary?from&to` → cifras de cierre `{period:{from,to}, sales_net, itbis_charged, purchases, itbis_paid, retentions_withheld_by_clients, retentions_made, receivables, payables, bank_unreconciled_count, drafts_count, voided_count, docs_without_ncf_count, period_closed:boolean|null}`. Pantalla «Informe para el contador»: selector de período (mes), tarjetas con las cifras, **lista de verificación** (borradores pendientes, movimientos bancarios sin conciliar, documentos fiscales sin NCF, período cerrado o abierto) con semáforo, y botones de descarga de los archivos que el contador pide: 606, 607, 608 (usar los endpoints que ya existen en `reports.js`), balanza de comprobación, libro diario y facturas del período (D1), cada uno con su enlace/descarga existente. Imprimible.

## 5. Pruebas obligatorias (cada familia, archivo propio `server/test/reports-<familia>.test.js`, `node:test`, mismo arnés que `pagination.test.js`)

- Sembrar datos conocidos (facturas, NC, anulados, borradores, pagos, asientos) y comprobar **cifras exactas** de cada endpoint (no solo `status 200`).
- Que anulados y borradores no se cuenten y las NC resten.
- Aislamiento por empresa (datos de otra empresa no aparecen).
- Permisos: un usuario con el perfil «Vendedor» (sin módulo `reports`) recibe 403; «Contador» recibe 200.
- Para saldos corridos y totales: la suma de filas = totales del endpoint.
- Cliente: `cd client && npx tsc -b` limpio. El barrido `client/e2e/sweep.mjs` debe seguir en 0 errores (añadir las rutas nuevas **no** es necesario; se verifica aparte).

## 6. Fuera de alcance

Envío del estado de cuenta por correo, programación de reportes, XLSX nativo (se usa CSV con BOM para Excel), reportes por centro de costo.
