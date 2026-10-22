# Instrucciones técnicas para Codex — PM-D1: índices de rendimiento (CUÁDRATE)

Rama: `fix/pm-d1-indices` (ya creada desde `feature/cuadrate-simple-advanced`). **No cambies de rama, no hagas push ni merge.**
Autorizó el alcance: el propietario del proyecto (2026-10-21: «haz lo más recomendado»; el cambio de esquema aditivo de PM-D1 quedó decidido como **Sí** en `CHECKLIST_DECISIONES_CUADRATE.md`). La **facturación electrónica no se toca**. Supervisa y aprueba: Claude (solo revisa; no programa).
Referencias: `RENDIMIENTO_ESCALABILIDAD_CUADRATE.md` (PF-1, PF-3) y `PLAN_MAESTRO_SEGURIDAD_CUADRATE.md` (PM-D1). Línea base: `cd server && npm test` → **144 pruebas, 144 verdes, 0 `todo`**.

## Problema (medido)
- `items` y `contacts` **no tienen ningún índice propio**: 22 consultas diarias hacen `SCAN items`/`SCAN contacts` sobre las filas de **todas** las empresas (27–29 ms con 500.000 ítems frente a 1–3 ms con índice).
- `journal_lines.entry_id` no tiene índice: borrar un asiento (lo que hace `post()` al editar o anular un documento) cuesta 70 ms con 900.000 líneas frente a 2 ms con índice.
- 118 claves foráneas sin índice; varias están en rutas calientes.

## Reglas generales
- **Solo índices**: `CREATE INDEX IF NOT EXISTS …`, **no únicos**, sin `DROP`, sin cambiar tablas/columnas ni datos. Sin migraciones ni cambios de lógica. Añádelos en `server/src/db.js` junto a los índices de rendimiento existentes, en un bloque propio comentado «Índices de rendimiento (PM-D1)», con nombres `idx_…`. Deben ser **idempotentes** (arrancar dos veces no falla) y funcionar sobre bases existentes.
- No toques el cliente, estilos ni la **facturación electrónica** (`ecf*.js`, `dgii.js`).
- No ejecutes nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo bases temporales.
- Sin decisiones fuera de lo descrito; si algo es ambiguo o quieres añadir un índice que no figura, **detente y repórtalo** (cada índice cuesta escritura y espacio).
- Si el sandbox bloquea `.git`, **no insistas con los commits** (Claude los hará). Deja fuera de commits `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/`, `server/database.sqlite`, `docs/instrucciones-codex/`.

## Índices a crear (conjunto cerrado; ajusta columnas solo si el plan lo exige y repórtalo)
| # | Tabla | Columnas | Motivo (consulta) |
|---|---|---|---|
| 1 | `items` | `(company_id, active, name)` | listados POS/catálogo/ordenados por nombre (`catalog.js:761`, `pos.js:241`, `pos-extra.js:187`, `notifications.js:136`) |
| 2 | `items` | `(company_id, reference)` | búsquedas por referencia (`catalog.js:171`, `import-center.js:124,203`, `db.js:450`) |
| 3 | `items` | `(company_id, barcode)` | `pos.js:251` |
| 4 | `items` | `(parent_id)` | variantes (`catalog.js:626,698`) |
| 5 | `items` | `(category_id)` | `inUse` de categorías (`catalog.js:331`) |
| 6 | `contacts` | `(company_id, name)` | listados ordenados, `pos.js:95` |
| 7 | `contacts` | `(company_id, identification)` | `import-center.js:121,179,222`, `ecf.js:306`, `dgii.js:18` |
| 8 | `contacts` | `(company_id, system_key)` | `purchases.js:117`, `db.js:1182` |
| 9 | `journal_lines` | `(entry_id)` | borrado en cascada y uniones por asiento (`accounting.js:151`, `post()`) |
| 10 | `payment_allocations` | `(sales_doc_id)` y 11 `(purchase_doc_id)` | `recalcSalesDoc`/`recalcPurchaseDoc` (`lib.js`), `purchases.js:203`, `sales.js:264,337` |
| 12 | `advance_applications` | `(sales_doc_id)`, 13 `(purchase_doc_id)`, 14 `(company_id)` | `sales.js:331`, `purchases.js:238`, `ledger.js:422` |
| 15 | `sales_docs` | `(contact_id)` | subconsultas correlacionadas de saldos por contacto (`catalog.js:245`) |
| 16 | `purchase_docs` | `(contact_id)` y 17 `(related_id)` | `catalog.js:245`, `lib.js:239`, `purchases.js:42` |
| 18 | `sales_docs` | `(recurring_id)` (parcial: `WHERE recurring_id IS NOT NULL`) y 19 `payments(recurring_id)` (parcial igual) | `recurring.js:35,36,103` |
| 20 | `sales_docs` | `(company_id, number)` | `ecf-receiver.js:182` (solo lectura) y base para PM-B7; **no único** |
| 21 | `purchase_docs` | `(company_id, contact_id, ncf)` | verificación de NCF duplicado (`purchases.js:153`) |
| 22 | `purchase_doc_lines` | `(doc_id)` | `ledger.js:267` (hoy recorre toda la tabla en cada asiento de compra) |
| 23 | `bank_transactions` | `(account_id)` | `catalog.js:395`, `money.js:380` |
| 24 | `inventory_movements` | `(warehouse_id)` | `inUse` y subconsultas de almacén (`catalog.js:721-725`) |
| 25 | `sales_doc_lines` y 26 `purchase_doc_lines` | `(item_id)` | existencia de uso de un ítem (`import-center.js:281`) |

(No añadas índices para consultas con `LIKE '%…%'`: no los usarían.)

## Pruebas y mediciones
1. **Nueva prueba `server/test/index-coverage.test.js`:** tras inicializar una base temporal, para una lista curada de las consultas anteriores (copia el SQL tal como está en el código, con parámetros de ejemplo) `EXPLAIN QUERY PLAN` **no contiene** `SCAN <tabla>` sobre la tabla grande correspondiente y usa un `idx_…` (acepta `USING INDEX`/`USING COVERING INDEX`). Incluye como mínimo: listado de ítems por empresa/orden, ítem por referencia, contacto por identificación, líneas de asiento por `entry_id`, asignaciones de pago por documento, líneas de compra por `doc_id`, movimientos por ítem.
2. **Idempotencia:** abrir la base dos veces (reimportar `db.js` en un proceso nuevo o ejecutar el bloque dos veces) no produce error.
3. **Sin efectos en datos:** `PRAGMA integrity_check` ok, `PRAGMA foreign_key_check` vacío y los recuentos de tablas iguales antes y después de crear los índices sobre una base con datos de prueba.
4. **Medición antes/después** (temporal, no es criterio de bloqueo pero repórtala con números exactos), usando las referencias de `docs/instrucciones-codex/ref/`: `plans.mjs` (junto con `sqlscan.mjs`) para contar consultas con recorrido completo de tablas grandes antes y después (hoy: **44**; objetivo: **≤ 10**, y lista de las que quedan con su motivo); `perf-exp.mjs` para el tiempo de crear facturas antes y después (**no debe degradarse más de un 10 %**); y una medición sintética de la consulta de ítems por empresa con 500.000 filas y del borrado de un asiento con 900.000 líneas, antes y después.
5. Suite completa verde.

## Criterios de aceptación (todos deben cumplirse)
1. Los índices del conjunto existen tras iniciar sobre una base nueva y sobre una existente, sin errores ni cambios de datos.
2. Las consultas curadas usan índice (prueba de planes).
3. Consultas con recorrido completo de tablas grandes: de 44 a **≤ 10** (se reportan las restantes).
4. El costo de escritura (crear facturas) no empeora más de un 10 %.
5. Suite completa verde (144 previas + las nuevas), **sin `todo`**; sin cambios de cliente, de lógica ni de facturación electrónica.
6. El reinicio sobre una base existente sigue funcionando (nota: construir índices sobre una base grande tarda la primera vez; repórtalo con el tamaño de prueba).

## Entrega
1. `cd server && npm test` (todo en verde). 2. Informe **exacto**: archivos (`git diff --stat`), lista final de índices creados (nombre y columnas), totales literales de `npm test`, mediciones antes/después, consultas que siguen recorriendo tablas (con motivo), decisiones tomadas y lo que no pudiste verificar. No declares éxito sin haber ejecutado las pruebas.
