# Rendimiento: auditoría y encargo (Codex)

Fecha de la auditoría: 16/10/2026. Rama de partida: la actual de integración. Trabaja en un worktree propio (`.worktrees/perf`, rama `fix/perf-codex`).

## 1. Cómo se midió

Con los datos de hoy todo responde en ~1–2 ms: el problema **no se ve** con poca información. Se creó una copia con volumen realista
(5 000 clientes, 5 000 productos, 60 000 facturas, 120 000 líneas, 120 000 movimientos) y se midió el API con `curl`.

Reproducir:

```bash
# 1) Base de PRUEBA con una empresa y usuarios (nunca la real). Ejemplo: arrancar la API con ALLOW_DEMO_REGISTER=1 y DB_PATH=/tmp/base.db,
#    registrar una empresa demo, parar la API.
# 2) Inflarla:
scripts/make-stress-db.sh /tmp/base.db /tmp/stress.db 1
# 3) Arrancar la API sobre la copia grande (otro puerto) y medir:
cd server && PORT=4700 DB_PATH=/tmp/stress.db ALLOW_DEMO_REGISTER=1 node src/index.js   # defina antes MFA_ENCRYPTION_KEY (clave de pruebas)
TOKEN=$(curl -s -X POST localhost:4700/api/auth/login -H 'content-type: application/json' -d '{"email":"<usuario>","password":"<la-clave-de-pruebas>"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")
curl -s -o /dev/null -w "%{time_total}s %{size_download}B\n" -H "authorization: Bearer $TOKEN" localhost:4700/api/reports/dashboard
```

## 2. Hallazgos medidos (datos grandes)

| Endpoint | Antes | Con 5 índices (experimento) | Causa |
|---|---|---|---|
| `GET /api/reports/dashboard` (la pantalla de inicio) | **> 90 s (no termina)** | 0.22 s | subconsultas sobre `sales_docs`/`purchase_docs` sin índice por contacto/estado |
| `GET /api/contacts` (lista de clientes) | **21–23 s** | 0.04 s | por cada cliente, `SUM(total-paid)` recorre toda `sales_docs` (SCAN) |
| `GET /api/contacts/summary` | **70 s** | 0.017 s | igual |
| `GET /api/subscription` (se llama en **cada** navegación) | 25 ms | 25 ms | `getUsage` filtra con `substr(COALESCE(created_at,date),1,10)` (no usa índice) y además hace `UPDATE` en un GET |
| `GET /api/items` sin `limit` | 25 ms pero **2.4 MB** | igual | el formulario de factura carga TODO el catálogo |
| `GET /api/contacts?type=client` sin `limit` | **2.1 MB** | igual | el formulario de factura carga TODOS los clientes |
| `GET /api/reports/receivables` | 1.5 MB | igual | sin paginar |
| `GET /api/reports/dgii-607` | 0.43 s y **10.6 MB** | igual | respuesta completa en memoria |
| Estáticos (`/assets/*.js`, 1 MB sin comprimir) | — | — | **sin compresión**; `Cache-Control: public, max-age=0` (revalida en cada visita) |

Índices del experimento (confirmaron la mejora; **no están en el repo todavía**):

```sql
CREATE INDEX x_sales_contact ON sales_docs(contact_id, doc_type, status);
CREATE INDEX x_sales_status  ON sales_docs(company_id, status, doc_type, due_date);
CREATE INDEX x_purch_contact ON purchase_docs(contact_id, doc_type, status);
CREATE INDEX x_sdl_doc       ON sales_doc_lines(doc_id);
CREATE INDEX x_inv_item_wh   ON inventory_movements(item_id, warehouse_id);
ANALYZE;
```

Otros hallazgos (cliente): al abrir "Nueva factura" se hacen ~13 llamadas al API (contactos, ítems, plantillas, impuestos, bancos,
almacenes, centros de costo, listas de precios, retenciones, suscripción, tours, legal…) y **cada pantalla vuelve a pedir** los mismos
catálogos sin caché. El bundle inicial es `index-*.js` 327 KB + `vendor-react` 166 KB + CSS 108 KB; `vendor-charts` pesa 394 KB.

## 3. Trabajo a realizar (por prioridad)

### P1 — Índices y mantenimiento de la base (el mayor impacto)
- Agregar en `server/src/db.js` (con `CREATE INDEX IF NOT EXISTS`, idempotentes, para bases nuevas y existentes) los índices de arriba y los que
  falten tras revisar `EXPLAIN QUERY PLAN` de las consultas más usadas: listas y resúmenes de contactos/ítems/documentos, dashboard, cuentas por
  cobrar/pagar, estado de cuenta, reportes de ventas, movimientos de inventario por producto, pagos por contacto, asientos por cuenta.
  Revisa también `purchase_docs`, `payments`, `payment_allocations`, `bank_transactions`, `journal_lines`.
- Reescribir las subconsultas correlacionadas de saldos por contacto (`receivable`, `payable`) como un `LEFT JOIN` contra una agregación
  (`GROUP BY contact_id`) o dejarlas apoyadas en el índice; comprobar con `EXPLAIN QUERY PLAN` que no haya `SCAN` de tablas grandes.
- `PRAGMA optimize` al cerrar/arrancar y `ANALYZE` tras crear índices; evaluar `PRAGMA synchronous=NORMAL` con WAL (ya está WAL), `cache_size` y
  `temp_store=MEMORY`. Documentar el riesgo de cada uno.
- Prueba permanente `server/test/perf-indexes.test.js`: con una base de tamaño medio generada en la prueba (p. ej. 5 000 facturas), afirmar que las
  consultas clave usan índice (`EXPLAIN QUERY PLAN` sin `SCAN <tabla grande>`).

### P2 — `/subscription` ligero
- No recalcular ni escribir en cada GET. Cachear el uso del ciclo por empresa (invalidar al crear/anular/borrar facturas o tickets POS) o apoyarse en un
  índice `(company_id, doc_type, status, created_at)` con comparación de rango en vez de `substr()`. `persistEvaluation` solo debe escribir si algo cambió.
- Misma revisión para `requireActiveSubscription` (se ejecuta en cada escritura).
- Mantener intactas las reglas de plan, gracia y solo lectura (tests de `subscription.test.js` deben seguir verdes).

### P3 — Buscadores y formularios que no carguen todo el catálogo
- Formularios de documentos (`client/src/pages/DocForm.tsx`, POS, pagos, etc.): dejar de pedir `/contacts` e `/items` completos. El componente `Combo`
  (`client/src/components/ui.tsx`) debe buscar en el servidor con `?q=...&limit=20` (con `debounce` ~200 ms) y mostrar los más recientes/frecuentes al abrir.
  Verificar que los endpoints ya aceptan `q` y `limit` (los listados usan `parsePaging`: parámetros `limit`, `offset`, `sort`, `dir`).
- El valor ya seleccionado (editar documento) se carga por id, no desde la lista completa.
- Conservar el comportamiento actual: crear cliente/producto desde el buscador, cantidad disponible en la lista de ítems, precios por lista de precios.

### P4 — Estáticos y red
- Compresión (gzip y, si es sencillo, brotli) para JSON > 1 KB y estáticos: middleware `compression` (versión exacta fijada) o `zlib` propio. Si en
  producción lo hará el proxy (Caddy/nginx en `deploy/`), activarlo ahí **y** dejar la opción en Express (variable de entorno para apagarla). Actualizar `docs/DESPLIEGUE.md`.
- `Cache-Control: public, max-age=31536000, immutable` para `/assets/*` (los nombres llevan hash) y `no-cache` para `index.html`.
- Comprobar que los PDF/exportaciones y los endpoints con tokens no se cacheen.

### P5 — Cliente: menos llamadas y menos peso
- Caché compartida en memoria para catálogos de referencia (impuestos, retenciones, plantillas de numeración, almacenes, centros de costo, listas de precios,
  cuentas bancarias, categorías): `stale-while-revalidate`, deduplicación de peticiones simultáneas y invalidación al guardar/editar/eliminar en esas pantallas.
  (Ojo: en desarrollo `React.StrictMode` duplica efectos; no es un problema en producción, pero la caché debe eliminar el doble pedido igualmente.)
- `/subscription`, `/tours` y `/legal/status` se piden una vez por sesión o con refresco por tiempo/evento, no en cada cambio de ruta.
- Reducir el bundle inicial: confirmar que `vendor-charts` (394 KB) y los reportes pesados se cargan solo en las pantallas que los usan; revisar
  `manualChunks` en `vite.config.ts`, dependencias duplicadas y CSS no usado. Objetivo: bajar el JS de la primera carga lo más posible sin romper nada.

### P6 — Respuestas grandes
- `reports/receivables`, `reports/payables`, `reports/dgii-607` (y 606/608): paginar en el servidor para la vista en pantalla (`limit/offset` + `X-Total-Count`) y
  dejar la **exportación** (CSV/XLSX/TXT) como flujo aparte que escribe en streaming o por bloques, sin armar 10 MB en memoria de una vez.
- Las pantallas que consumen esos reportes deben seguir funcionando (totales correctos aunque la tabla esté paginada).

## 4. Criterios de aceptación (con la base de 60 000 facturas / 5 000 clientes / 5 000 productos)

| Medida | Meta |
|---|---|
| `GET /api/reports/dashboard` | < 300 ms |
| `GET /api/contacts?limit=25` y `/contacts/summary` | < 150 ms, respuesta < 100 KB |
| `GET /api/subscription` | < 10 ms y sin escritura si nada cambió |
| Abrir "Nueva factura" (llamadas al API) | ≤ 6, ninguna de más de 100 KB |
| Buscar cliente/producto en el buscador | < 150 ms por búsqueda |
| Estáticos de la primera carga | transferidos comprimidos; segunda visita sin descargar `/assets/*` |
| Pantallas de reportes pesados | primera página < 500 ms |

Entregar un `docs/RENDIMIENTO_RESULTADOS.md` con la tabla antes/después (mismos comandos de la sección 1) y cualquier meta que no se alcance, con el motivo.

## 5. Reglas

- Nada de cambiar el comportamiento visible ni los contratos de la API sin actualizar quien los consume en el mismo cambio.
- Aislamiento entre empresas intacto: toda consulta nueva filtra por `company_id`/`req.cid`; mantener verdes `tenant-sweep`, `tenant-isolation` (actualizar su conteo
  de rutas si agregas rutas con parámetros, tras auditarlas) y `legal-purge`.
- Tablas nuevas con `company_id` necesitan columna `id`.
- Todo cambio con prueba. Al final: `cd server && npm test`, `cd client && npx tsc -b` (restaurar `client/tsconfig.tsbuildinfo` con `git checkout --`), `cd client && npx vite build`.
- Sin dependencias nuevas salvo una de compresión justificada, con versión exacta.
- No tocar la base real (`server/devs_erp.db`) ni el servidor del puerto 4000. Trabaja solo con copias.
- Commits pequeños por prioridad (P1, P2, …) en la rama `fix/perf-codex`.
