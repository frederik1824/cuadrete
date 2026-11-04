# Medición SQLite (Node 24+)

Desde la raíz, usa exclusivamente una base sintética nueva. No modifica código ni
configuración de la aplicación. El directorio padre de la base debe existir.

```sh
node scripts/load/seed-load-db.mjs --db /tmp/carga.db --companies 2 --clients 50 --items 100 --invoices 200 --out /tmp/carga-tokens.json
DB_PATH=/tmp/carga.db API_LIMIT_PER_MINUTE=10000000 AUTH_LIMIT_PER_MINUTE=10000000 PORT=4999 node server/src/index.js > /tmp/carga-server.log 2>&1
# En otra terminal:
node scripts/load/run-load.mjs --base http://127.0.0.1:4999 --tokens /tmp/carga-tokens.json --scenario all --steps 1,5,10,25,50 --duration 30 --wal /tmp/carga.db-wal --server-log /tmp/carga-server.log --out /tmp/carga-resultados
# Detén el servidor antes de verificar para obtener una vista estable:
node scripts/load/verify-after-load.mjs --db /tmp/carga.db --writes /tmp/carga-resultados/writes.json
```

La siembra usa `app.handle`, IP distinta por empresa, correo `example.invalid`,
stock inicial de al menos un millón por producto e historial de 90 días. Inhabilita
correo saliente en su propio proceso mediante el entorno de staging. Cierra la BD;
no inicia servidor ni programadores. Tokens nuevos, exclusivos, modo `0600`.
Rechaza bases existentes, nombres protegidos, `/data` (también mediante enlace del
directorio padre) y extensiones distintas de `.db`. No reutilices un proceso que
ya importó `db.js` para sembrar otra base. Para volumen mayor ya existe
`scripts/make-stress-db.sh`; no se duplica aquí.

Todas las rutas siguientes llevan `/api`; GET no tiene cuerpo:

| Escenario | Ruta y cuerpo | Fuente |
|---|---|---|
| read-heavy | GET `/reports/dashboard`, `/sales/invoice?limit=20&offset=0`, `/contacts?limit=20&offset=0`, `/items?limit=20&offset=0` | `routes/reports.js`, `routes/sales.js`, `routes/catalog.js`, `pagination.js` |
| invoices | POST `/sales/invoice`: `{contact_id,lines:[{description,quantity:1,price:100}]}`; 1–3 líneas | `test/payments-integrity.test.js` |
| sales-inventory | Misma factura, cada línea añade `item_id` inventariable; el flujo factura descuenta stock | `routes/sales.js` (`applyInventory`) |
| payments | GET `/sales/invoice/:id`; dos POST `/payments/in` simultáneos con `{account_id,contact_id,allocations:[{doc_id,amount:saldo}]}`; GET posterior | `test/payments-integrity.test.js`, `routes/money.js` |
| journal | POST `/accounting/entries`: `{date,description,lines:[{account_id:receivable,debit:100,credit:0},{account_id:sales,debit:0,credit:100}]}` | `routes/accounting.js` (`validateManual`, POST entries) |
| reports | GET `/reports/dashboard`, `/reports/receivables`, `/reports/dgii-607`, `/accounting/trial-balance`; `from=2000-01-01&to=hoy` | `routes/reports.js`, `routes/accounting.js` |
| mixed | 70% operaciones read-heavy, 20% escrituras (facturas/inventario/pagos/asientos), 10% reports | Composición de los anteriores |
| blocking | N usuarios de reportes en primera empresa y **un usuario adicional** de listados ligeros en segunda empresa | Rutas anteriores |

Siembra: POST `/auth/register` de `test/session-renewal.test.js`; POST `/contacts`
con `{name,email,is_client:1}`; POST `/items` con
`{name,type:'product',price:100,cost:40,track_inventory:1,allow_negative:0}`;
POST `/items/:id/initial-stock` con `{quantity,unit_cost:40}`;
GET `/accounting/accounts` y `/bank-accounts`; facturas con `{contact_id,date,lines}`.
Cuerpos del CRUD y existencias tomados de `routes/catalog.js`.

Cada usuario elige una empresa al azar (excepto blocking). Los escalones son
secuenciales, sin reiniciar datos; usa otra siembra para comparar ejecuciones.
Pagos renueva la factura si está saldada. El par de pagos puede duplicar las
peticiones simultáneas de esos usuarios: JSON informa `peakInFlight`. En mixed
los porcentajes corresponden a operaciones, no a peticiones internas de pagos.

JSON por escenario contiene muestras crudas, agregados por ruta/rol/escalón,
códigos HTTP, errores 5xx, locked y transporte separados, carreras de pagos,
y WAL máximo/final y muestras cada segundo. `RESUMEN.md` contiene tablas.
`writes.json` guarda IDs de facturas, pagos y asientos 2xx por empresa; se guarda
al terminar cada escalón y ante SIGINT/SIGTERM (espera solicitudes pendientes).
Un cierre forzado puede perder el escalón actual. El directorio de salida debe
carecer de `writes.json`; se rechaza sobrescribir una ejecución previa.

Sonda GET `/api/health` cada 100 ms, incluso con otra sonda pendiente; informa
p50/p95/p99/máximo y errores. Es un **indicador HTTP** de bloqueo, incluye cola,
red local y retrasos del generador, no una lectura directa del event loop del
servidor. Timeout por petición: 30 s. Duración incluye drenaje; pet/s usa tiempo
real transcurrido. Percentiles nearest-rank; muestras vacías: `null`.
429/401/403 quedan visibles: revisar límites, expiración del token y suscripción
antes de interpretar throughput. Los redirects se rechazan. Solo origen local.

Verificador: SQLite solo lectura, integridad/FK, `reconcile`, pertenencia de IDs,
numeración duplicada, sobrepagos, asientos desbalanceados y negativos prohibidos.
También acepta el JSON de tokens como `--writes` para comprobar la siembra.
Salida JSON: 0 limpio, 1 hallazgos/error. Uso inválido de siembra/carga: 2.
Tolerancias monetarias: 0.005 en chequeos adicionales; `reconcile` conserva 0.02.

```sh
node --test server/test/load-harness.test.js
npm --prefix server test
```

El humo usa `app.handle` sin sockets. La ejecución HTTP debe verificarse fuera
del sandbox; no se infiere rendimiento a partir del humo.

Siembra y carga rechazan `NODE_ENV=production`, `DB_PATH` que empiece por `/data`
y la existencia de `/data/cuadrate.db` o `/data/devs_erp.db`, antes de actuar
(salida 2). El verificador de solo lectura no aplica esta guardia.

La columna `locked`, basada en el cuerpo HTTP, **no es fiable**: el servidor
responde con errores genéricos. La cifra válida es `step.serverLocked`: usa
`--server-log <archivo>` para contar líneas nuevas con `SQLITE_BUSY` o
`database is locked` (sin distinguir mayúsculas) al terminar cada escalón.
El archivo debe existir al iniciar; se excluye su contenido previo y cada línea
se cuenta una sola vez. Las líneas parciales se cuentan cuando llega su salto
de línea. Mantén el mismo archivo sin rotarlo durante la carga. Sin esta opción,
`serverLocked` es `null` (no medido), no cero.

Cada carrera incluye `outcome`: `one` (un 201), `double` (dos 201),
`none-already-paid` (ningún 201 y GET 200 con `paid >= total - 0.005`) o
`none-unexpected` (resto). `step.raceOutcomes` cuenta los cuatro resultados;
`RESUMEN.md` destaca `double` y `none-unexpected` y muestra `serverLocked`.

Para aceptar hallazgos heredados, guarda una verificación antes de la carga y
pásala después como `--baseline /tmp/verify-anterior.json`. Se comparan los
`count` de todas las comprobaciones de conciliación y las longitudes de
`duplicateNumbers`, `overpaid`, `unbalanced` y `negativeStock`. La salida añade
`baselineDelta: [{id, before, after}]`; ninguna cifra puede aumentar. Una
comprobación nueva se compara con cero. Integridad, FK y pertenencia de IDs
siguen siendo obligatorias. Sin línea base se exige ausencia de hallazgos.
