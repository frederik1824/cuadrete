# Instrucciones técnicas para Codex — Integridad financiera P1, P2 y P5 (CUÁDRATE)

Rama: `fix/integridad-p1-p2-p5` (ya creada desde `feature/cuadrate-simple-advanced`). **No cambies de rama, no hagas push ni merge.**
Autorizó el alcance: el propietario del proyecto (2026-10-21: "Autorizo P1, P2 y P5"). Supervisa y aprueba: Claude (solo revisa; no programa).
Referencia: `INTEGRIDAD_FINANCIERA_CUADRATE.md` (IF-1, IF-2, §6, §9). Línea base: `cd server && npm test` → **138 pruebas, 138 verdes, 0 `todo`**.

## Reglas generales
- Solo los archivos indicados. **Sin cambios de esquema** (ni tablas, columnas, índices ni triggers), sin migraciones, sin tocar datos existentes, sin tocar el cliente, estilos ni diseño.
- **No cambies la lógica fiscal** (numeración, NCF, e-CF, retenciones, impuestos). Solo validaciones de importes y recálculo, como se describe.
- No ejecutes nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo pruebas con bases temporales.
- Sin decisiones fuera de lo descrito; si algo es ambiguo o exige salirte del alcance, **detente y repórtalo**.
- Estilo del código circundante (mensajes en español, `HttpError`, `tx`, `round2`). Un commit por punto si el sandbox te lo permite (si `.git` está bloqueado, **no insistas**: Claude hará los commits). Mensajes `fix(integridad): P1 …`, terminados con `Co-Authored-By: Codex <noreply@openai.com>`. Deja fuera `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/`, `server/database.sqlite`, `docs/instrucciones-codex/`.
- Reproducción manual segura (base temporal, no toca nada real): `node docs/instrucciones-codex/ref/integrity-exp.mjs "$(pwd)"`. Hoy imprime E1 (`paid` 200 sobre una factura de 100) y E2 (reembolso de 5000 contra una nota de 10). **Después de tus cambios E1 y E2 deben dar HTTP 400** (los otros experimentos E3–E6 corresponden a puntos no autorizados y seguirán igual).

---

## P1 — Pagos: validar asignaciones acumuladas por documento (IF-1)

**Problema (reproducido):** en `createPayment` (`server/src/routes/money.js`, ~líneas 200-212) cada asignación se valida contra `d.total - d.paid`, pero `paid` solo se recalcula después de insertar todas; dos asignaciones al mismo documento en un mismo pago pasan ambas la validación y sobrepagan.

**Cambio:**
1. En el `map` de asignaciones de `createPayment`, acumula por documento (por ejemplo un `Map` `docId → importe ya asignado en este pago`) y valida `acumulado_con_esta_asignación ≤ round2(d.total - d.paid) + 0.005`. Mensaje: `El monto asignado al documento ${d.number} excede su saldo pendiente.` (HTTP 400). Aplica a ventas (`dir='in'`) y a compras (`dir='out'`). Dividir un pago exactamente en varias asignaciones al mismo documento que **sumen** el saldo sigue permitido.
2. **No** añadas una guarda global `paid ≤ total` en `recalcSalesDoc`/`recalcPurchaseDoc`: una nota de crédito sobre una factura pagada deja `paid > total` por diseño, y una guarda así impediría anular pagos de documentos ya sobrepagados.
3. La ruta de aplicación de anticipos (`POST /advances/:direction/:paymentId/apply`, mismo archivo) **ya** relee el documento y recalcula tras cada asignación, así que no tiene este defecto: **no la cambies**; solo cúbrela con una prueba que lo confirme.

**Pruebas** (archivo nuevo `server/test/payments-integrity.test.js`, base temporal; usa de modelo `server/test/bank-reconciliation.test.js` para el arnés `request`):
- Dos asignaciones de 100 a una factura de 100 en un pago → 400; no se crea el pago, ni asignaciones, ni movimiento bancario; `paid` sigue en 0.
- Dos asignaciones de 40 y 60 a la misma factura de 100 → 201; `paid = 100`; estado cerrada.
- Asignaciones a dos documentos distintos → 201.
- Igual comportamiento para un pago de salida a una compra (`/api/payments/out`).
- Anticipo aplicado dos veces al mismo documento en una sola llamada, con total mayor al saldo → 400; menor o igual → 201.
- Un pago normal de una factura con nota de crédito aplicada sigue funcionando.

**Aceptación P1:** pruebas nuevas verdes; suite completa en verde; el experimento E1 devuelve 400.

---

## P2 — Reembolsos: tope, vínculo y recálculo de la factura (IF-2)

**Problema (reproducido):** en `createPayment` (~líneas 213-217) una asignación con `refund_doc_id` solo comprueba que la nota de crédito exista; no valida monto, cliente ni lo ya reembolsado, y el recálculo se ejecuta sobre la **nota de crédito**, que `recalcSalesDoc` ignora, así que la factura relacionada queda con `paid` desactualizado (al anular después el reembolso tampoco se recalcula).

**Cambio:**
1. Validar `refund_doc_id`: la nota existe, es de la empresa, `doc_type='credit_note'`, **no está anulada** y tiene `related_id` (factura). Si el pago trae `contact_id`, debe coincidir con el de la nota; si no lo trae, no se exige (revisa los llamadores en `server/src/routes/pos.js` y `server/src/routes/returns.js` y no los rompas).
2. Tope: el reembolso acumulado (esta asignación + las demás del mismo pago a esa nota + lo ya reembolsado antes por pagos de salida no anulados con `sales_doc_id` = esa nota) no puede superar el **total de la nota**, **ni** el crédito a favor de la factura relacionada, calculado como `max(0, factura.paid − factura.total)` con `paid` ya recalculado. Mensaje en español, HTTP 400. Si los flujos existentes de devolución de POS necesitan otro orden (nota → reembolso) para cumplir el tope, **respeta el orden actual** y reporta cualquier conflicto sin forzar.
3. Recalcular la factura relacionada: en `server/src/lib.js`, `recalcSalesDoc` debe, **si el documento es una nota de crédito con `related_id`, recalcular la factura relacionada** (en vez de retornar sin hacer nada). Con eso quedan cubiertos el alta y la **anulación** de reembolsos (`POST /payments/:direction/:id/void` ya llama a `recalcSalesDoc` con el `sales_doc_id` de las asignaciones). No cambies la fórmula de `paid` ni la lógica de estado.

**Pruebas** (en `server/test/payments-integrity.test.js` o un archivo nuevo `server/test/refund-integrity.test.js`):
- Factura 100 pagada completa + nota de crédito de 10: reembolso de 5000 → 400; reembolso de 10 → 201; reembolso adicional de 1 → 400; `paid` de la factura queda consistente (100) tras el reembolso, y vuelve a 110 si se anula el pago de reembolso.
- Nota anulada → 400; nota de otro cliente (pago con contacto distinto) → 400; nota de otra empresa → 400 sin filtrar datos.
- Factura **sin pagar** (100) con nota de crédito de 100: reembolso de 100 → 400 (no hay crédito a favor).
- Los flujos de devolución de POS y de `returns` existentes siguen verdes (corre `pos.test.js`, `pos-credit.test.js`, `returns.test.js`).
- Además, tras estas pruebas `reconcile(db)` (de `server/src/reconcile.js`) no reporta `sales_paid_vs_applications`.

**Aceptación P2:** pruebas nuevas y existentes verdes; el experimento E2 devuelve 400; suite completa verde.

---

## P5 — Ampliar la conciliación de solo lectura (IF-5, IF-9)

**Archivo:** `server/src/reconcile.js` (+ `server/test/reconcile.test.js`). Mantén el contrato actual: `reconcile(database)` solo ejecuta `SELECT`, no importa `db.js`, devuelve `{ ok, findings, tolerance, checks }` y cada hallazgo muestra **solo ids e importes** (nunca nombres, correos ni datos personales). El script `scripts/reconcile-totals.mjs` no cambia.

**Comprobaciones nuevas** (añade cada una a `CHECKS` con `id`, `title` en español y SQL con el parámetro de tolerancia donde aplique; actualiza `RECONCILE_CHECK_IDS`). Las consultas están validadas en `INTEGRIDAD_FINANCIERA_CUADRATE.md` §6; adáptalas para devolver filas (no conteos), con `company_id`:
1. `inventory_vs_movements`: ítems tipo producto con `track_inventory=1` cuya `quantity` difiere de la suma de `inventory_movements` (> 0.0001). Muestra `item_id`, `stored`, `expected`.
2. `sales_doc_without_journal`: facturas, notas de crédito y de débito emitidas (no `draft` ni `void`) sin asiento (`ref_type='sales'`).
3. `purchase_doc_without_journal`: facturas de proveedor, gastos menores y notas de débito de compra emitidos sin asiento (`ref_type='purchase'`).
4. `payment_without_journal`: pagos no anulados sin asiento (`ref_type='payment'`).
5. `payment_without_bank_tx`: pagos no anulados sin movimiento bancario (`payment_in`/`payment_out`).
6. `bank_tx_orphan_payment`: movimientos bancarios `payment_in`/`payment_out` cuyo pago no existe o está anulado.
7. `journal_orphan_document`: asientos `sales`/`purchase` cuyo documento ya no existe.
8. `inventory_movement_of_void_document`: movimientos de inventario (`sale`, `credit_note`, `remission`) de documentos de venta anulados.
9. `sales_number_gaps`: huecos de numeración entre el mínimo y el máximo usados por plantilla (solo documentos de venta con número; usa la versión **correcta** de la consulta del informe — la primera versión comparaba `next_number` y daba falsos positivos). Muestra `company_id`, `prefix`, `used`, `min`, `max`.

**Pruebas** (extiende `server/test/reconcile.test.js`, que usa una base en memoria con tablas mínimas; añade las tablas necesarias): para cada comprobación, un caso limpio (0) y un caso con el defecto (1 hallazgo, ids correctos); verifica que ninguna comprobación devuelve columnas de texto personal; la comprobación de huecos no da falsos positivos con plantillas de otras tablas; y que `reconcile` no escribe (el test de solo lectura existente sigue verde).

**Aceptación P5:** pruebas verdes; la salida de `node scripts/reconcile-totals.mjs <copia.db>` sigue funcionando (pruébala sobre una **copia temporal** de la base de pruebas, no sobre una real); suite completa verde.

---

## Entrega
1. Tras cada punto: `cd server && npm test` (debe quedar en verde, sin `todo` nuevos). Al final, también `npm --prefix client run build` (no debería cambiar nada del cliente).
2. Informe **exacto** final: por punto, archivos modificados (`git diff --stat`), totales literales de `npm test`, salida de E1/E2 tras el cambio, lo que no pudiste ejecutar o verificar, conflictos encontrados con flujos existentes (POS/devoluciones) y cualquier decisión que tuviste que tomar. No declares éxito sin haber ejecutado las pruebas.
