# Instrucciones técnicas para Codex — PM-D2: consultas de inventario con `company_id` (CUÁDRATE)

Rama: `fix/pm-d2-inventario` (ya creada desde `feature/cuadrate-simple-advanced`). **No cambies de rama, no hagas push ni merge.**
Autorizó el alcance: el propietario del proyecto (2026-10-21: «puedes continuar … haz lo más recomendado»; la facturación electrónica **no se toca**). Supervisa y aprueba: Claude (solo revisa; no programa).
Referencias: `RENDIMIENTO_ESCALABILIDAD_CUADRATE.md` (PF-2) y `PLAN_MAESTRO_SEGURIDAD_CUADRATE.md` (PM-D2). Línea base: `cd server && npm test` → **143 pruebas, 143 verdes, 0 `todo`**.

## Problema (medido)
Las consultas de inventario filtran por `item_id` (y a veces `warehouse_id`) **sin `company_id`**, así que no pueden usar los índices existentes `idx_inv_mov (company_id, item_id)` e `idx_inventory_item_warehouse (company_id, item_id, warehouse_id)` y recorren toda la tabla `inventory_movements` de **todas** las empresas. Con 1.000.000 de movimientos sintéticos cuesta **46 ms por consulta** frente a **1,5 ms** con índice, y se ejecuta varias veces por línea de documento. El hilo del servidor es único: ese tiempo no atiende a nadie más.

## Reglas generales
- **Sin cambios de esquema** (nada de índices nuevos, columnas ni tablas; los índices son PM-D1, otra tarea). Sin migraciones. No toques el cliente, estilos, diseño ni la **facturación electrónica** (`server/src/routes/ecf*.js`, `server/src/dgii.js`).
- No cambies resultados: solo añade el filtro por empresa para que el motor use los índices existentes. No cambies la lógica de negocio ni los mensajes.
- No ejecutes nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo bases temporales.
- Sin decisiones fuera de lo descrito; si algo es ambiguo, **detente y repórtalo**.
- Estilo del código circundante. Si el sandbox bloquea `.git`, **no insistas con los commits** (Claude los hará). Deja fuera de commits `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/`, `server/database.sqlite`, `docs/instrucciones-codex/`.

## Cambios (solo estas consultas)
1. `server/src/lib.js:144-146` `recalcItemQty(itemId)`: la firma no recibe la empresa. Obtén `company_id` del ítem con una lectura por clave primaria (`SELECT company_id FROM items WHERE id=?`) y filtra `SUM(quantity)` por `company_id=? AND item_id=?`. Si el ítem no existe, conserva el comportamiento actual (no falla). No cambies la firma pública.
2. `server/src/lib.js:172` (`addMovement`, verificación de existencia): añade `company_id=?` con `cid` (ya disponible en la función).
3. `server/src/routes/catalog.js:740` (transferencia entre almacenes, existencia de origen): añade `company_id=?` con `req.cid`.
4. `server/src/routes/catalog.js:721-722` (listado de almacenes: subconsultas correlacionadas `… WHERE m.warehouse_id=w.id` / `warehouse_id=w.id`): añade `m.company_id=w.company_id` (y en la segunda `company_id=w.company_id`).
5. `server/src/routes/reports.js:222` (existencia por almacén: `… WHERE item_id=i.id AND warehouse_id=?`): añade `company_id=i.company_id`.
6. **No cambies** `catalog.js:725` (`inUse` solo recibe el id del almacén; lo cubrirá un índice en PM-D1), `catalog.js:154`, ni consultas que ya filtran por empresa.
7. Para poder probar el plan de las consultas de `lib.js`, extrae **solo esas dos sentencias SQL** a constantes exportadas con nombre claro (p. ej. `SQL_ITEM_STOCK_TOTAL`, `SQL_ITEM_STOCK_BY_WAREHOUSE`) y úsalas en el código; no refactorices nada más.
8. `server/test/tenant-sql-allowlist.json`: las sentencias de este alcance dejarán de estar «sin filtro de empresa»; la prueba `tenant-sql-guard` fallará por **entradas obsoletas**: elimina de la lista **solo** las entradas que ya no se detectan (no añadas ni reclasifiques otras).

## Pruebas (archivo nuevo `server/test/inventory-company-scope.test.js`, base temporal)
1. **Planes de consulta:** con una base que tenga el esquema real y algunos miles de movimientos de varias empresas, `EXPLAIN QUERY PLAN` de las dos constantes de `lib.js` **no contiene** `SCAN inventory_movements` y usa `idx_inv_mov` o `idx_inventory_item_warehouse`.
2. **Comportamiento sin cambios:** con dos empresas con ítems y movimientos: (a) `recalcItemQty` deja `items.quantity` igual a la suma de sus movimientos; (b) venta que excede el stock se rechaza con el mismo mensaje y respeta `allow_negative`; (c) transferencia entre almacenes rechaza origen sin existencia y acepta con existencia; (d) el listado de almacenes devuelve el mismo valor y número de ítems; (e) el reporte de existencia por almacén da los mismos totales; (f) los movimientos de la empresa B **no afectan** a las cantidades de A.
3. La conciliación `reconcile` (`inventory_vs_movements`) no reporta hallazgos tras estas pruebas.

## Criterios de aceptación (todos deben cumplirse)
1. Las consultas de `lib.js:145/172` y de `catalog.js:740` filtran por empresa y usan índice (plan verificado en la prueba para `lib.js`).
2. Resultados idénticos antes y después en las pruebas de comportamiento.
3. Suite completa verde (143 previas + las nuevas), **sin `todo`**; `tenant-sql-guard` verde con la lista de permitidos actualizada solo por las entradas ya resueltas.
4. Sin cambios de esquema, de cliente ni de facturación electrónica.
5. Medición opcional pero deseada: con una base sintética de 1.000.000 de movimientos (temporal), tiempo de `recalcItemQty` antes/después (reporta los números exactos; no es criterio de bloqueo).

## Entrega
1. `cd server && npm test` (todo en verde). 2. Informe **exacto**: archivos (`git diff --stat`), totales literales de `npm test`, entradas eliminadas de la lista de permitidos (cuáles), medición antes/después si la hiciste, decisiones tomadas y lo que no pudiste verificar. No declares éxito sin haber ejecutado las pruebas.
