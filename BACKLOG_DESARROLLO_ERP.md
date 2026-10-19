# BACKLOG TÉCNICO DE DESARROLLO — DEVS_ERP
**Especificación de Requerimientos y Tareas de Ingeniería**
**Documento Derivado de la Auditoría Comparativa con herramienta de referencia**
**Versión:** 1.0 · Para ejecución en próximas fases de desarrollo

---

## ÍNDICE DE TAREAS Y PRIORIZACIÓN

| ID | Tarea | Módulo | Prioridad | Estado | Complejidad |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **TSK-P0-01** | Control de Períodos Contables y Bloqueo de Meses | Contabilidad | P0 (Bloqueante) | ✅ Completado (`2a8c533`) | Media (M) |
| **TSK-P0-02** | Proceso de Cierre de Ejercicio Anual | Contabilidad | P0 (Bloqueante) | ✅ Completado (`23cad6b`) | Media (M) |
| **TSK-P1-01** | Importador y Actualizador Masivo desde Excel (.xlsx) | Catálogo / Inventario | P1 (Esencial) | ✅ Completado (`TSK-P1-01`) | Media (M) |
| **TSK-P1-02** | Pantalla Dedicada para Ajustes Físicos de Inventario | Inventario | P1 (Esencial) | ✅ Completado (`efc2b89`) | Baja (S) |
| **TSK-P1-03** | Exportador Nativo a Excel (.xlsx) para Reportes 606 y 607 | Reportes | P1 (Esencial) | ✅ Completado (`TSK-P1-03`) | Baja (S) |
| **TSK-P2-01** | Asistente de Conciliación Bancaria con Extracto | Tesorería / Bancos | P2 (Productividad)| ✅ Completado (`TSK-P2-01`) | Alta (L) |
| **TSK-P2-02** | Consulta y Autocompletado de RNC en Padrón DGII | Contactos | P2 (Productividad)| ✅ Completado (`812561d`) | Baja (S) |
| **TSK-P2-03** | Asociación de Conduces Previos en Facturación | Ventas | P2 (Productividad)| ✅ Completado (`723962f`) | Media (M) |
| **TSK-P3-01** | Bandeja de Recepción y Aprobación Comercial e-CF | Compras / e-CF | P3 (Avanzado) | ✅ Completado (`TSK-P3-01`) | Alta (L) |
| **TSK-P3-02** | Cron Job de Notificaciones Automáticas de Cobro | Ventas / Cobranza | P3 (Avanzado) | ✅ Completado (`TSK-P3-02`) | Media (M) |
| **TSK-P3-03** | Módulo de Activos Fijos y Depreciación Acumulada | Contabilidad | P3 (Avanzado) | ✅ Completado (`TSK-P3-03`) | Alta (L) |

---

## ESPECIFICACIÓN DETALLADA DE TAREAS

### TSK-P0-01: Control de Períodos Contables y Bloqueo de Meses
- **Módulo afectado:** Contabilidad y Auditoría Fiscal (`server/src/ledger.js`, `client/src/pages/Accounting.tsx`).
- **Problema actual:** Un usuario puede registrar o editar facturas con fechas de meses pasados que ya fueron declarados a la DGII en el 606/607, alterando retroactivamente la contabilidad histórica.
- **Comportamiento esperado:** Existirá una pantalla similar a la observada en herramienta de referencia (`/closing-periods`) donde se listen los 12 meses del año. Un mes marcado como *"Cerrado"* no permitirá crear, editar ni anular facturas, pagos ni asientos con fecha en ese rango. Solo un usuario Administrador puede reabrir un período cerrado.
- **Componentes involucrados:**
  - Frontend: `client/src/pages/Accounting.tsx` (nueva pestaña *"Períodos contables"*).
  - Backend: `server/src/routes/accounting.js` (`GET /closing-periods`, `POST /closing-periods/:id/toggle`).
  - Validación de Middleware: Función `assertPeriodOpen(companyId, date)` en `server/src/ledger.js` y `server/src/routes/sales.js`.
- **Cambios en Base de Datos:**
  ```sql
  CREATE TABLE IF NOT EXISTS closing_periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    year INTEGER NOT NULL,
    month INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'closed'
    closed_at TEXT,
    closed_by INTEGER REFERENCES users(id),
    reopened_at TEXT,
    reopened_by INTEGER REFERENCES users(id),
    UNIQUE(company_id, year, month)
  );
  ```
- **Criterios de Aceptación:**
  1. Si octubre 2026 está cerrado, un intento de emitir una factura con fecha `2026-10-05` debe retornar HTTP 400 *"El período contable octubre 2026 se encuentra cerrado"*.
  2. En el frontend, el selector de mes cerrado muestra un badge rojo *"Cerrado"* con botón *"Reabrir"* solo para administradores.
- **Pruebas necesarias:** Test unitario intentando insertar asiento en mes cerrado; test e2e de cierre y reapertura de mes.

---

### TSK-P0-02: Proceso de Cierre de Ejercicio Anual
- **Módulo afectado:** Contabilidad General (`server/src/ledger.js`, `client/src/pages/Accounting.tsx`).
- **Problema actual:** Al finalizar el año fiscal, los balances de ingresos y gastos no se cancelan contra la cuenta de patrimonio de cierre (*Resultado del Ejercicio / Utilidades Retenidas*).
- **Comportamiento esperado:** Al seleccionar *"Cerrar Año"*, el sistema calcula la utilidad o pérdida neta (Ingresos - Costos - Gastos) y genera automáticamente un asiento de cierre al 31 de diciembre que pone en cero las cuentas nominales y traslada el resultado a la cuenta patrimonial `3.1.05 - Resultados Acumulados`.
- **Componentes involucrados:**
  - Backend: `POST /api/accounting/close-year` en `server/src/routes/accounting.js`.
  - Frontend: Botón de acción en la pantalla de períodos contables con diálogo de confirmación y resumen financiero.
- **Criterios de Aceptación:**
  1. La suma total de débitos y créditos del asiento de cierre debe ser exactamente igual.
  2. Todas las cuentas de clase 4 (Ingresos), 5 (Costos) y 6 (Gastos) quedan con balance cero para el 1 de enero del nuevo ejercicio.

---

### TSK-P1-01: Importador y Actualizador Masivo desde Excel (.xlsx)
- **Módulo afectado:** Catálogo de Productos y Servicios (`server/src/routes/catalog.js`, `client/src/pages/Items.tsx`).
- **Problema actual:** Los clientes nuevos deben registrar sus productos manualmente uno por uno en la interfaz.
- **Comportamiento esperado:** Pantalla de subida de archivo Excel con:
  - Botón *"Descargar plantilla Excel"* con columnas: `Nombre, Referencia/SKU, Código de barra, Precio de venta, Costo inicial, Impuesto (ITBIS), Categoría, Almacén, Cantidad inicial`.
  - Subida de archivo `.xlsx` con validación en vivo de filas (filas válidas vs filas con error).
  - Opción de *"Importar nuevos"* o *"Actualizar existentes por SKU"*.
- **Componentes involucrados:**
  - Backend: Dependencia `exceljs` en `server/package.json`.
  - Endpoint: `POST /api/catalog/items/import` y `GET /api/catalog/items/template`.
  - Frontend: Modal `ImportItemsModal` en `client/src/pages/Items.tsx`.
- **Criterios de Aceptación:**
  1. Puede procesar un archivo con 1,000 productos en menos de 3 segundos dentro de una transacción SQLite (`BEGIN TRANSACTION ... COMMIT`).
  2. Si una fila tiene precio inválido o SKU repetido, la fila se reporta con su número de línea y motivo de error sin romper el resto de filas válidas.

---

### TSK-P1-02: Pantalla Dedicada para Ajustes Físicos de Inventario
- **Módulo afectado:** Inventario (`server/src/routes/catalog.js`, `client/src/pages/Inventory.tsx`).
- **Problema actual:** La tabla de movimientos registra entradas y salidas, pero no existe una pantalla para que el encargado de bodega ingrese el *"Stock Contado"* físico y el sistema calcule la diferencia.
- **Comportamiento esperado:** Formulario similar a `/inventory-adjustment` de herramienta de referencia:
  - Selector de almacén y fecha.
  - Tabla con: `Producto | Stock Sistema | Cantidad Contada | Diferencia | Costo Unitario | Valor del Ajuste`.
  - Motivo del ajuste (Merma, Daño, Conteo físico anual, Sobrante).
  - Al guardar: genera movimientos en `inventory_movements` y asiento contable automático contra la cuenta de *Pérdida por Ajuste de Inventario*.
- **Criterios de Aceptación:**
  1. El stock físico resultante en el kardex refleja la cantidad contada.
  2. Se genera el comprobante de ajuste con numeración correlativa (`AJ-000001`).

---

### TSK-P1-03: Exportador Nativo a Excel (.xlsx) para Reportes 606 y 607
- **Módulo afectado:** Reportes Fiscales (`server/src/routes/reports.js`, `client/src/pages/TaxReports.tsx`).
- **Problema actual:** Los reportes 606 y 607 se muestran en pantalla y exportan a texto/CSV plano, lo que requiere formateo manual por parte de los contadores.
- **Comportamiento esperado:** Botón *"Descargar Excel DGII"* que genere un libro `.xlsx` con encabezados verdes oficiales, columnas numéricas formateadas (`RD$ #,##0.00`) y fechas `YYYYMMDD`.
- **Componentes involucrados:**
  - Backend: Función `generateTaxReportExcel(type, period, rows)` utilizando `exceljs`.
  - Endpoint: `GET /api/reports/fiscal/excel?tipo=606&periodo=202610`.
- **Criterios de Aceptación:**
  1. El archivo descargado abre sin advertencias en Microsoft Excel, Google Sheets y LibreOffice.
  2. Los totales coinciden exactamente con la declaración de ITBIS del período.

---

### TSK-P2-01: Asistente de Conciliación Bancaria con Extracto
- **Módulo afectado:** Tesorería y Bancos (`client/src/pages/Banks.tsx`, `server/src/routes/money.js`).
- **Problema actual:** No existe herramienta para cruzar el estado de cuenta que entrega el banco (Popular, BHD, Banreservas) con los pagos registrados en el sistema.
- **Comportamiento esperado:**
  - Subida de extracto bancario en CSV u OFX.
  - Interfaz de dos columnas: a la izquierda movimientos del banco, a la derecha movimientos registrados en Devs_ERP.
  - Coincidencia automática por monto y fecha cercana (±2 días).
  - Checkbox para marcar movimientos conciliados y guardar el período de conciliación con saldo inicial, depósitos en tránsito y cheques en circulación.
- **Cambios en Base de Datos:**
  ```sql
  CREATE TABLE IF NOT EXISTS bank_reconciliations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
    statement_date TEXT NOT NULL,
    statement_balance REAL NOT NULL,
    book_balance REAL NOT NULL,
    difference REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', -- 'draft' | 'reconciled'
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  ALTER TABLE bank_transactions ADD COLUMN reconciliation_id INTEGER REFERENCES bank_reconciliations(id);
  ```

---

### TSK-P2-02: Consulta y Autocompletado de RNC en Padrón DGII
- **Módulo afectado:** Contactos (`client/src/pages/Contacts.tsx`, `server/src/routes/catalog.js`).
- **Comportamiento esperado:** Al escribir un RNC de 9 dígitos o Cédula de 11 dígitos en la creación de cliente o proveedor, el sistema consulta el padrón oficial y autocompleta el campo *"Razón Social"* y *"Estado Tributario"*, previniendo errores ortográficos y comprobantes rechazados por la DGII.

---

### TSK-P3-01: Bandeja de Recepción y Aprobación Comercial e-CF
- **Módulo afectado:** Compras y Facturación Electrónica (`server/src/routes/purchases.js`).
- **Comportamiento esperado:** Al recibir el archivo XML del comprobante fiscal electrónico emitido por un proveedor (`E31`, `E34`, etc.), el sistema lo procesa, extrae automáticamente el RNC del emisor, monto e ITBIS, y ofrece dos botones: *"Aprobar Comercial"* o *"Rechazar"*, firmando el XML de acuse de recibo para remitirlo a la DGII y creando automáticamente la factura de proveedor.
