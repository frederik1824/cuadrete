# Integridad financiera y transaccional de CUÁDRATE.cloud

Fecha: 2026-10-21 · Rama revisada: `feature/cuadrate-simple-advanced` (commit `9acb0d5`) · Continúa [AUDITORIA_GENERAL_CUADRATE.md](AUDITORIA_GENERAL_CUADRATE.md) y [SEGURIDAD_MULTITENANT_CUADRATE.md](SEGURIDAD_MULTITENANT_CUADRATE.md).
Fase: **solo diagnóstico y documentación**. No se modificó código del repositorio, producción ni datos. Los experimentos se ejecutaron con un script en el directorio temporal de la sesión sobre una **base temporal sintética**; las consultas de consistencia, en **solo lectura** sobre copias locales de desarrollo.
Quién implementa: según el esquema de trabajo, Claude audita y diseña; **Codex implementa** tras tu autorización; cada propuesta de §9 incluye criterios de aceptación.

## 0. Resumen ejecutivo

| Severidad | Hallazgos |
|---|---|
| **Alto** | IF-1 sobrepago por asignaciones repetidas · IF-2 reembolso sin tope y `paid` desactualizado · IF-3 sin idempotencia (reintentos duplican facturas y consumen NCF) · IF-4 doble envío simultáneo del mismo e-CF a la DGII · IF-5 el mayor es derivado y anular/editar destruye el rastro (no reconstruible, sin bitácora por empresa) |
| **Medio** | IF-6 recurrentes no atómicas (duplican documentos) · IF-7 recordatorios de pago pueden enviarse dos veces · IF-8 borrados físicos sin política · IF-9 referencias polimórficas sin clave foránea · IF-10 el modelo de concurrencia depende de un solo proceso |
| **Bajo** | IF-11 `Date.now()` como identificador de referencia · IF-12 `reconcile` (conciliar movimiento) sin control de período · IF-13 `tx()` no es seguro con `async` (hoy no se usa así) |

**Lo que sí está bien (verificado con evidencia):**
- Crear/editar/anular facturas, pagos y compras ocurre dentro de una transacción (`tx`), que incluye la numeración: si algo falla, el número no se consume (`sales.js:180-245`, `money.js:165-246`).
- La venta de POS es atómica: factura, pagos y anticipos en una sola transacción (`pos.js` ~línea 312).
- La validación de existencia negativa y el movimiento de inventario ocurren dentro de la misma transacción (`lib.js` `addMovement`).
- El cierre de período se hace cumplir también en la capa contable: `post()` valida el período del asiento anterior y del nuevo (`ledger.js:390-399`).
- Una factura con pagos, notas o firma electrónica no se puede editar (`sales.js:262-267`).
- En las copias locales: `foreign_key_check` sin violaciones, `integrity_check` correcto, **0** descuadres entre `items.quantity` y sus movimientos, **0** documentos emitidos sin asiento, **0** pagos vigentes sin movimiento bancario ni asiento, **0** huecos de numeración (ver §6). Las bases son diminutas (≤ 19 documentos): esto valida el método, **no** prueba que producción esté limpia.

**Límites:** no se probó concurrencia real entre procesos, cortes de red reales ni cargas altas; los fallos intermedios se simularon con un `TRIGGER` y un `fetch` simulado. No se auditó el cliente salvo el control de doble clic del POS.

## 1. Modelo transaccional (lo que hay)

| Aspecto | Estado |
|---|---|
| Motor | SQLite embebido, **una sola conexión** (`node:sqlite` `DatabaseSync`), WAL, `foreign_keys=ON`, `synchronous` por defecto (FULL) (`db.js:9-14`) |
| Transacciones | `tx()` abre `BEGIN` (diferida) o `SAVEPOINT` anidado y hace `ROLLBACK` ante excepción (`db.js:337-351`) |
| Aislamiento práctico | Todo es síncrono: una petición no se intercala con otra **salvo en los `await`** (PDF, correo, DGII, hash de contraseña). Los controles "lee y luego escribe" son seguros mientras no haya `await` entre medio |
| Bloqueos | Sin `busy_timeout`, sin `BEGIN IMMEDIATE`: no hay protección si aparece un segundo proceso (IF-10) |
| Mayor contable | **Derivado** de los documentos: `post()` borra y reconstruye el asiento de cada documento (`ledger.js:395`); `rebuildLedger` borra todo lo no manual (`:417`) |
| Dinero | `REAL` (ver A-2 de la auditoría general) |

## 2. Hallazgos (con evidencia)

### IF-1 — Un pago puede asignar el mismo documento varias veces y sobrepagarlo (Alto)
- **Evidencia:** `routes/money.js:209`. Cada asignación se valida contra `d.total - d.paid`, y `paid` solo se recalcula **después** de insertar todas (`:238-243`). Dos asignaciones a la misma factura en un mismo pago pasan ambas la validación.
- **Experimento E1 (reproducido):** factura de 100; pago con dos asignaciones de 100 a la misma factura → HTTP 201, `paid = 200`, estado `closed`, dos filas en `payment_allocations`.
- **Consecuencia:** cuentas por cobrar negativas, banco con un ingreso doble y asiento descuadrado frente a la realidad; la factura queda "cerrada" con 100 de más.
- **Probabilidad:** media (cliente web con un bug, API directa, importaciones).
- **Solución:** acumular los importes por documento dentro del pago y validar el total acumulado contra el saldo; (la guarda global `paid ≤ total` en los recálculos se **descartó** al implementar: una nota de crédito sobre una factura pagada deja `paid > total` por diseño y la guarda impediría anular pagos de documentos ya sobrepagados). **Riesgo de aplicar:** bajo; no cambia lógica fiscal.

### IF-2 — Reembolso sin tope ni vínculo, y `paid` de la factura queda desactualizado (Alto)
- **Evidencia:** `routes/money.js:213-217`: con `refund_doc_id` solo se verifica que exista la nota de crédito de la empresa; no se valida monto, contacto ni lo ya reembolsado; luego `recalc` solo se ejecuta sobre el id de la **nota de crédito**, que `recalcSalesDoc` ignora (solo factura/nota de débito), así que la **factura** no se recalcula.
- **Experimento E2:** nota de crédito de 10; pago de salida de 5.000 contra ella → HTTP 201, salida bancaria de −5.000, `paid` de la factura sin cambios (110). Cualquier recálculo posterior (p. ej. anular otro pago) lo llevaría a −4.890.
- **Consecuencia:** salida de dinero arbitraria registrada como "reembolso" y saldos inconsistentes. Requiere permiso de pagos (módulo compras), no es público.
- **Solución:** validar que la nota exista, no esté anulada, sea del contacto, y que `monto ≤ total de la nota − reembolsado`; recalcular la factura relacionada tras el pago. **Riesgo:** bajo-medio (toca flujos de devolución de POS; cubrir con las pruebas de `returns`/`pos`).

### IF-3 — Sin idempotencia: reintentar o doble envío duplica documentos y consume NCF (Alto)
- **Evidencia:** no existe ninguna llave de idempotencia en servidor ni cliente (búsqueda de `idempot|request_id|client_ref` sin resultados relevantes); `takeNumber` consume un número fiscal por cada POST (`lib.js:61-69`). El cliente solo bloquea por estado local (`Pos.tsx` `busy`).
- **Experimento E3:** el mismo POST de factura dos veces → dos facturas (`B0200000003`, `B0200000004`).
- **Consecuencia:** un reintento por red lenta, doble clic fuera del POS o un cliente de API que repite la llamada emite facturas y comprobantes fiscales duplicados; un NCF consumido no se puede devolver.
- **Solución:** cabecera `Idempotency-Key` por petición de creación (facturas, compras, pagos, venta POS, devoluciones): tabla `idempotency_keys(company_id, key, route, request_hash, response, created_at)` con `UNIQUE(company_id, key)`; misma llave + mismo cuerpo → devuelve la respuesta guardada; misma llave + cuerpo distinto → 409. El cliente genera la llave al abrir el formulario. **Riesgo:** medio (cambio de esquema y de cliente; no altera la lógica fiscal). Requiere tu autorización por el esquema.

### IF-4 — Doble envío simultáneo de un e-CF a la DGII (Alto)
- **Evidencia:** `routes/ecf.js:403-418`. El estado `signed` se comprueba **antes** de los `await` de red y solo se actualiza a `sent` **después** de la respuesta; no hay bloqueo, ni tiempo límite en `fetch`, ni reconsulta por `trackId` antes de reintentar.
- **Experimento E4:** dos solicitudes simultáneas de envío del mismo e-CF (DGII simulada) → **2 envíos a la DGII**, ambas 200, `trackId` final = el del segundo (el primero se pierde).
- **Consecuencia:** el mismo e-NCF presentado dos veces (rechazo, duplicado fiscal o ambigüedad de estado); si el proceso cae tras aceptar la DGII y antes de la escritura local, el sistema muestra "firmado" y permite reenviar.
- **Solución:** reclamo atómico (`UPDATE … SET ecf_status='sending' WHERE id=? AND ecf_status IN ('signed','rejected')` y comprobar `changes = 1`), `AbortSignal.timeout`, recuperación de estados `sending` colgados con consulta del resultado a la DGII, y registro del `trackId` antes de cualquier reintento. **Riesgo:** medio-alto: afecta el flujo fiscal; validar contra el ambiente de certificación de la DGII antes de producción.

### IF-5 — El mayor es derivado; anular o editar destruye el rastro y no hay bitácora por empresa (Alto)
- **Evidencia:** `post()` borra el asiento y lo reconstruye (`ledger.js:395`); anular una factura elimina físicamente sus movimientos de inventario (`lib.js:192-196`, `sales.js` void) y anular un pago elimina su movimiento bancario (`money.js:266`, `purchases.js:245`); editar una factura borra y reinserta sus líneas (`sales.js:290`). No hay tabla de auditoría por empresa (solo `platform_audit` y `doc_events` para eventos de envío).
- **Experimento E6:** factura con producto; al anularla: movimientos de inventario 1 → 0, asientos 1 → 0; queda solo `status='void'`.
- **Consecuencia:** no se puede reconstruir qué se vendió, descontó o contabilizó en el momento original; no se sabe quién cambió qué ni cuándo (solo `created_by` del creador); una disputa o auditoría fiscal depende de respaldos.
- **Solución (por fases, §8):** (1) bitácora de auditoría inalterable por empresa escrita en la misma transacción; (2) anulaciones por **contra-asiento y contra-movimiento** en lugar de borrado. **Riesgo:** (1) bajo; (2) alto: cambia el modelo contable (no hacer sin revisión fiscal/contable).

### IF-6 — Facturas recurrentes no atómicas (Medio)
- **Evidencia:** `routes/recurring.js:88-91`: se crea el documento (`generate`, su propia transacción) y **después**, en otra sentencia, se avanza `next_date`; si falla entre ambos (error, caída), la corrida siguiente genera el mismo documento otra vez.
- **Experimento E5:** con un fallo forzado en la actualización de `next_date`, dos corridas generaron **2 documentos** para la misma fecha.
- **Solución:** envolver generación + avance de fecha en una sola transacción y añadir una guarda de unicidad `(recurring_id, fecha)` (índice único parcial; cambio de esquema que requiere tu autorización). **Riesgo:** bajo.

### IF-7 — Recordatorios de pago: verificar-y-enviar a través de un `await` (Medio)
- **Evidencia:** `routes/delivery.js:266-282`: se consulta si hubo un recordatorio reciente, se envía el correo (`await sendMail`) y solo después se registra el evento. Un envío manual (`POST /delivery/reminders/process`) mientras corre el trabajo horario duplica correos a clientes finales.
- **Solución:** reservar primero (insertar el evento `payment_reminder` antes de enviar y marcarlo `error` si falla) o un candado por empresa. **Riesgo:** bajo.

### IF-8 — Borrados físicos sin política (Medio)
Inventario de eliminaciones físicas en rutas (no migraciones): `sales.js:290` líneas de factura (edición), `sales.js:356` documentos en borrador/cotización/orden/conduce anulado, `purchases.js:209,264` líneas y compras equivalentes, `purchases.js:245` y `money.js:266,419-420` movimientos bancarios (anular pago o eliminar manual/transferencia), `money.js:152-153` aplicaciones de anticipo y asientos, `accounting.js:114,204` cuentas y asientos manuales, `catalog.js:388-392` cuentas de banco, `import-center.js:291` movimientos de inventario al deshacer una importación, `lib.js:194` movimientos al anular o editar, `recurring.js:138` recurrencias, `ledger.js:395,417` asientos (reconstrucción). Los documentos numerados no se borran (solo se anulan) y las cuentas/contactos/ítems usan `inUse`; **pero** la eliminación de movimientos bancarios e inventario al anular y el borrado de asientos manuales no dejan rastro. **Solución:** ver §8 (política y disparadores). 

### IF-9 — Referencias polimórficas sin clave foránea (Medio)
`journal_entries(ref_type, ref_id)`, `inventory_movements(ref_type, ref_id)`, `bank_transactions(ref_type, ref_id)`, `doc_events(doc_kind, doc_id)`, además de `sales_docs.related_id`, `recurring_id`, `purchase_doc_id`: el motor no impide huérfanos. Hoy las comprobaciones locales dieron 0 huérfanos (§6). **Solución:** ejecutar estas comprobaciones de forma periódica (ampliando `reconcile.js`) y, donde sea posible, añadir claves foráneas reales.

### IF-10 — La concurrencia depende de un solo proceso (Medio, riesgo futuro)
- **Evidencia:** conexión única síncrona; `tx` usa `BEGIN` diferida; sin `busy_timeout`; `takeNumber` es "leer y luego actualizar" (`lib.js:61-69`); un segundo proceso (otro contenedor, un script de restauración/copia, un worker) puede intercalarse entre la lectura y la escritura y duplicar números o dar `SQLITE_BUSY` a mitad de una transacción.
- **Solución:** si se escala a más de un proceso: `BEGIN IMMEDIATE`, `busy_timeout`, `UPDATE … RETURNING` atómico para numeración, índice único de numeración (A-3) y revisar los trabajos programados (M-6). Mientras haya un solo proceso, mantener la prohibición de `await` dentro de `tx`.

### Hallazgos menores
- **IF-11:** `Date.now()` como `ref_id` de ajustes y transferencias (`catalog.js:319,736`, `money.js:442`): dos operaciones en el mismo milisegundo de una misma empresa compartirían referencia y sus asientos/movimientos se mezclarían al reconstruir.
- **IF-12:** `POST /bank-transactions/:id/reconcile` alterna `reconciled` sin `assertPeriodOpen` (`money.js` ~línea 408).
- **IF-13:** `tx()` usa un contador global (`db.js:337`) y no es seguro si una función `async` se pasa a `tx`; hoy ninguna lo hace (verificado con búsqueda).

## 3. Verificación por área solicitada

| Área | Resultado |
|---|---|
| 1. Facturas | Atómicas; edición bloqueada tras pagos/notas/firma; **sin idempotencia (IF-3)**; editar borra y reinserta líneas (IF-5) |
| 2. Numeración | Se consume dentro de la transacción (sin huecos por reversión); **sin `UNIQUE`** en base (A-3); un solo proceso la protege (IF-10) |
| 3. Pagos y abonos | Atómicos; saldo validado por asignación pero **no acumulado (IF-1)**; reembolsos sin tope (IF-2); sin `PUT` de pagos (solo anular) |
| 4. Cuentas por cobrar | `paid` es columna desnormalizada recalculada por `recalcSalesDoc`; consistente salvo IF-1/IF-2; conciliable con `reconcile.js` |
| 5-6. Productos, inventario, almacén | `quantity` desnormalizada = suma de movimientos (0 diferencias locales); existencia negativa validada dentro de la transacción; anular elimina movimientos (IF-5) |
| 7. Compras y gastos | Misma estructura que ventas; NCF de proveedor único solo por validación de aplicación (`purchases.js:153`); gasto menor atómico |
| 8. Eliminación y modificación | IF-8 |
| 9. Concurrencia | Segura hoy por conexión única y código síncrono, salvo los `await` (IF-4, IF-7); frágil si se agrega un proceso (IF-10) |
| 10. Fallos de conexión | Sin tiempo límite en llamadas a la DGII; estado de envío puede quedar inconsistente con la DGII (IF-4) |
| 11. Reintentos | Ninguna llave de idempotencia (IF-3); no hay reintentos automáticos del cliente (bueno), pero el usuario o la red sí los provocan |
| 12. Errores inesperados | La transacción revierte todo lo que hace dentro de `tx`; los pasos fuera de `tx` (recurrentes, recordatorios, envío e-CF) pueden dejar estados parciales (IF-4, IF-6, IF-7) |

## 4. Restricciones y claves foráneas

- **FK:** activadas; 82 tablas; `foreign_key_check` sin violaciones en las copias. Las hijas principales (`sales_doc_lines`, `payment_allocations`, `journal_lines`) tienen `ON DELETE CASCADE`: borrar el padre borra las hijas (correcto para borradores; peligroso si se permitiera borrar documentos emitidos, hoy bloqueado por la aplicación).
- **UNIQUE existentes relevantes:** `sales_docs.share_token` (parcial), `inventory_adjustments(company_id, number)`, recepción e-CF `(company_id, rnc_emisor, encf)`, `users.email`, `sessions.token_hash`. Ni `number_templates`, ni `sales_docs`, ni `payments`, ni `purchase_docs` tienen unicidad de número (verificado en el esquema).
- **UNIQUE que faltan:** `sales_docs(company_id, doc_type, number)` (NCF/número de factura), `payments(company_id, direction, number)`, `purchase_docs(company_id, contact_id, ncf)` (hoy solo por validación), `(recurring_id, fecha)`.
- **CHECK que faltan:** `paid ≥ 0` y `paid ≤ total` (con excepciones de notas), importes no negativos en pagos y asignaciones.

## 5. Reconstrucción y trazabilidad

| Pregunta | Hoy |
|---|---|
| ¿Se puede reconstruir el saldo de una factura? | Sí, desde pagos/anticipos/notas (`recalcSalesDoc`) |
| ¿Se puede reconstruir el mayor? | Sí, desde los documentos **vigentes** (`rebuildLedger`), no desde lo que fue |
| ¿Se puede reconstruir el inventario? | Solo con los movimientos que sobreviven; los de documentos anulados o editados ya no existen |
| ¿Quién creó/cambió/anuló un documento? | Creó: `created_by`. Cambios y anulación: no se registra el usuario ni el valor anterior; hay motivo de anulación (`void_reason`) |
| ¿Eventos de entrega y e-CF? | `doc_events` y `ecf_events` (envío, correo, firma, recordatorios) |
| Auditoría por empresa | **No existe**; solo `platform_audit` (acciones de plataforma) |

## 6. Consultas de conciliación validadas (solo lectura)

Se ejecutaron sobre la copia local y sobre dos respaldos locales; todas dieron **0** salvo donde se indica. Quedan listas para ampliar `server/src/reconcile.js` (propuesta §9, P5):

```sql
-- inventario desnormalizado vs movimientos
SELECT COUNT(*) FROM items i WHERE i.type='product' AND i.track_inventory=1
  AND ABS(i.quantity - COALESCE((SELECT SUM(quantity) FROM inventory_movements m WHERE m.item_id=i.id),0)) > 0.0001;
-- documentos emitidos sin asiento
SELECT COUNT(*) FROM sales_docs d WHERE d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('draft','void')
  AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.company_id=d.company_id AND e.ref_type='sales' AND e.ref_id=d.id);
-- (equivalentes para compras: ref_type='purchase'; pagos: ref_type='payment')
-- pago vigente sin movimiento bancario / movimiento bancario de pago anulado o inexistente
SELECT COUNT(*) FROM payments p WHERE p.status<>'void' AND NOT EXISTS (SELECT 1 FROM bank_transactions b WHERE b.ref_type IN ('payment_in','payment_out') AND b.ref_id=p.id);
SELECT COUNT(*) FROM bank_transactions b WHERE b.ref_type IN ('payment_in','payment_out') AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.id=b.ref_id AND p.status<>'void');
-- huérfanos polimórficos y movimientos de documentos anulados
SELECT COUNT(*) FROM journal_entries e WHERE e.ref_type='sales' AND NOT EXISTS (SELECT 1 FROM sales_docs d WHERE d.id=e.ref_id);
SELECT COUNT(*) FROM inventory_movements m JOIN sales_docs d ON d.id=m.ref_id WHERE m.ref_type IN ('sale','credit_note','remission') AND d.status='void';
-- huecos de numeración por plantilla (solo ventas)
SELECT d.company_id,t.prefix,COUNT(*) FROM sales_docs d JOIN number_templates t ON t.id=d.template_id WHERE d.number IS NOT NULL
 GROUP BY d.company_id,t.id HAVING COUNT(*) <> MAX(CAST(SUBSTR(d.number,LENGTH(t.prefix)+1) AS INTEGER))-MIN(CAST(SUBSTR(d.number,LENGTH(t.prefix)+1) AS INTEGER))+1;
```
Nota: una primera versión del chequeo de huecos de numeración dio falsos positivos (comparaba `next_number` con documentos de otras tablas) y se descartó; la versión de arriba es la correcta y dio 0. El inventario ↔ asiento (importes) y los saldos bancarios ↔ mayor **no se verificaron**.

## 7. Registro de auditoría inalterable y política anti-borrado (evaluación)

**Conviene, y es la pieza que más reduce el riesgo (IF-5).** Propuesta técnica:

1. **Tabla `audit_log` por empresa**, solo inserción: `id, company_id, at, user_id, ip, action, entity, entity_id, before_json, after_json, prev_hash, hash`. Se escribe **dentro de la misma transacción** que el cambio (si la transacción revierte, no queda registro falso). Cubre: crear/editar/anular facturas, compras, pagos, anticipos, asientos manuales, ajustes de inventario, cambios de precios/costos, usuarios y permisos, configuración fiscal y numeraciones.
2. **Cadena de hashes** por empresa (`hash = sha256(prev_hash + contenido)`): detecta alteraciones; un verificador periódico recorre la cadena y alerta.
3. **Inalterabilidad "por usuarios ordinarios":** no existe ni existirá ninguna ruta de la API que actualice o borre `audit_log`; además `TRIGGER BEFORE UPDATE/DELETE … RAISE(ABORT)`. Limitaciones honestas: un trigger no frena a quien tenga acceso al archivo de la base ni a código malicioso en el servidor; **la inalterabilidad real exige anclar la cadena fuera del servidor** (p. ej. publicar el último hash diario junto al respaldo externo cifrado).
4. **Excepción controlada:** la purga/eliminación legal de una empresa borra su bitácora; el trigger debe permitirlo solo mediante un mecanismo explícito dentro de `purgeCompany` (p. ej. una fila de autorización temporal en la misma transacción) y dejar una constancia en `platform_audit`. (Importante: `purgeCompany` también actualiza `platform_audit`; **no** se debe aplicar la misma política a esa tabla sin rediseñar la purga.)
5. **Política de borrado:** (a) ningún documento numerado se elimina nunca (hoy se cumple por código; reforzar con trigger `BEFORE DELETE ON sales_docs WHEN OLD.status NOT IN ('draft') OR OLD.number IS NOT NULL`); (b) anular = estado + **contra-movimiento** de inventario y bancario y **contra-asiento** (en lugar de borrar), lo que cambia el modelo del mayor (hoy derivado): **no implementar sin revisión contable/fiscal**; (c) eliminaciones manuales de movimientos bancarios y asientos manuales: permitidas solo con motivo obligatorio y registro en la bitácora; (d) el deshacer de importaciones queda dentro de un lote identificado y registrado.
6. **Costo/rendimiento:** una fila por operación (≈ unas pocas por documento); con 5.000 empresas, decenas de millones de filas al año: planificar retención/archivo y almacenamiento (ver auditoría general, riesgo de base única).

## 8. Escenarios de prueba (para que Codex los implemente tras tu autorización)

Todos con datos sintéticos, base temporal y la app en proceso; los de concurrencia usan `Promise.all` (los `await` de red/PDF/correo son los únicos puntos de intercalado), y los de fallos intermedios usan `TRIGGER ... RAISE` o un envoltorio que falla en la N-ésima sentencia.

| # | Escenario | Resultado esperado | Hoy |
|---|---|---|---|
| T1 | Mismo POST de factura dos veces (con y sin `Idempotency-Key`) | Con llave: 1 factura y respuesta repetida; sin llave: documentado | **Falla** (E3) |
| T2 | Pago con la misma factura asignada 2 veces | 400; `paid` ≤ `total` | **Falla** (E1) |
| T3 | Pago que suma más que el saldo en varias asignaciones al mismo documento | 400 | **Falla** |
| T4 | Reembolso mayor que la nota de crédito / de otro cliente / de nota anulada | 400; factura relacionada recalculada | **Falla** (E2) |
| T5 | Dos envíos simultáneos del mismo e-CF (DGII simulada con latencia) | 1 solo envío; el otro 409 | **Falla** (E4) |
| T6 | Caída de la respuesta de la DGII tras aceptar (simulada) y reintento | No se reenvía sin consultar el `trackId` | **Falla** |
| T7 | Falla forzada entre crear el documento recurrente y avanzar la fecha | 1 documento por fecha | **Falla** (E5) |
| T8 | Recordatorio manual mientras corre el trabajo horario | 1 correo por factura | **Falla** (diseño) |
| T9 | Falla forzada en la N-ésima sentencia de crear factura / pago / compra / venta POS (para cada N) | Ninguna fila parcial y NCF sin consumir | Esperado ✓ (prueba de regresión) |
| T10 | Anular factura / pago: reconstruir inventario, banco y mayor "antes" desde la bitácora | Reconstruible | **Falla** (E6) |
| T11 | Secuencia aleatoria de operaciones (crear, pagar, anular, editar, devolver) y al final `reconcile` + consultas de §6 | 0 hallazgos | Por medir |
| T12 | `rebuildLedger` vs mayor incremental tras la secuencia de T11 | Idénticos | Por medir |
| T13 | Escritura en período cerrado por cada ruta de escritura (descubrimiento automático) | 400 en todas | Mayormente ✓; revisar IF-12 |
| T14 | Intento de borrar documentos emitidos / movimientos de documentos vigentes por API y por SQL directo (trigger) | Rechazo | API ✓; SQL directo ✗ |
| T15 | `audit_log`: intento de UPDATE/DELETE por API y por SQL; verificación de la cadena de hashes tras manipular una fila | Rechazo / alerta | No existe |
| T16 | Dos procesos sobre el mismo archivo (script hijo): numeración y `SQLITE_BUSY` | Sin duplicados ni errores a mitad de transacción | Por medir (IF-10) |
| T17 | Reintento de importación y de deshacer importación | Idempotente | Por medir |

## 9. Propuestas y prioridades

| P | Acción | Cubre | Esfuerzo | Riesgo | ¿Requiere tu autorización especial? |
|---|---|---|---|---|---|
| P1 | Validar asignaciones acumuladas por documento y guardia `paid ≤ total` en los recálculos | IF-1 | Bajo | Bajo | No (corrección sin esquema) |
| P2 | Tope y validación de reembolsos + recalcular la factura relacionada | IF-2 | Bajo | Bajo-medio | No (revisar `returns`/POS) |
| P3 | Reclamo atómico, tiempo límite y recuperación en envío e-CF | IF-4 | Medio | Medio-alto (fiscal) | Revisión de implicaciones fiscales antes |
| P4 | Recurrentes en una sola transacción + guarda de unicidad; reserva de recordatorios | IF-6, IF-7 | Bajo | Bajo | Esquema para la guarda (opcional) |
| P5 | Ampliar `reconcile.js` con las consultas de §6 y programarlo con alerta | IF-5, IF-9 | Bajo | Bajo | No |
| P6 | `Idempotency-Key` en creaciones (servidor + cliente) | IF-3 | Medio | Medio | Sí (nueva tabla y cambio de cliente) |
| P7 | Índices únicos de numeración y CHECK de importes | A-3, §4 | Bajo | Medio (datos existentes) | Sí (esquema; revisar duplicados en un respaldo real primero) |
| P8 | `audit_log` con cadena de hashes, triggers y anclaje externo | IF-5, IF-8 | Alto | Medio | Sí (esquema y política) |
| P9 | Anulación por contra-asiento y contra-movimiento (fin del borrado de historial) | IF-5 | Alto | **Alto (contable/fiscal)** | Sí, con revisión contable |
| P10 | Preparar la base para varios procesos (`BEGIN IMMEDIATE`, `busy_timeout`, numeración atómica) | IF-10 | Medio | Medio | Solo si se escala |

**Orden recomendado:** P1 → P2 → P5 → P4 → P3 → P6 → P7 → P8 → P9 → P10. P1, P2 y P5 son correcciones pequeñas y de bajo riesgo que cierran los dos defectos de saldo demostrados y dan visibilidad.

## 10. Qué no se verificó

- Producción: no se tocó; no se midió volumen real ni duplicados reales (hay que correr las consultas de §6 sobre un respaldo de producción).
- Concurrencia entre procesos y fallos de red reales; la DGII se simuló.
- Inventario ↔ importes del mayor, saldos bancarios ↔ mayor, años cerrados y activos fijos.
- El cliente (más allá del bloqueo de doble clic del POS) y los trabajos de importación a gran escala.
- Comportamiento real de la DGII ante un e-NCF repetido (hay que confirmarlo en el ambiente de certificación antes de definir la política de reintento de P3).

## 11. Pendiente de tu autorización

Esta fase terminó: solo diagnóstico. Indica qué prioridades autorizas; para cada una preparo la instrucción técnica con criterios de aceptación y la delego a Codex, y reviso su diff y sus pruebas antes de aprobar. Las que tocan esquema (P4 opcional, P6, P7, P8) o el modelo contable (P9) necesitan tu aprobación específica.

## 12. Estado de ejecución (2026-10-21)

Autorizados e implementados por Codex, revisados por Claude: **P1, P2 y P5** (rama `fix/integridad-p1-p2-p5`).
- **P1:** `createPayment` acumula las asignaciones por documento; E1 ahora devuelve 400 (antes `paid=200`).
- **P2:** el reembolso valida nota existente, no anulada, relacionada a una factura de la empresa, mismo contacto y tope por nota y por crédito a favor de la factura; `recalcSalesDoc` sobre una nota de crédito recalcula su factura relacionada. E2 ahora devuelve 400 (antes salida de 5.000).
- **P5:** `reconcile.js` suma 9 comprobaciones de solo lectura (inventario vs movimientos, documentos/pagos sin asiento, pagos sin movimiento bancario, movimientos huérfanos, asientos huérfanos, movimientos de documentos anulados, huecos de numeración).
- **Verificación:** suite 141/141 verdes, 0 `todo`; las pruebas nuevas fallan contra el código original; flujos de POS y devoluciones sin conflictos; cliente compila.
- **No corregido todavía:** IF-3 a IF-10 (P3, P4, P6 a P10). Los datos históricos ya inconsistentes (si existieran) no se modificaron; la conciliación los señalará.
