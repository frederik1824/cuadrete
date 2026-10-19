# Paginación y orden en listados (COR-11) — especificación

Aprobado por el usuario el 14/10/2026. Objetivo: listados fluidos con miles de registros **sin romper el formato actual de las respuestas** (los listados siguen devolviendo un **arreglo JSON**).

## 1. Contrato de API (compatible hacia atrás)

Parámetros **opcionales** en los listados: `limit` (1–200), `offset` (≥ 0), `sort` (columna permitida), `dir` (`asc`|`desc`).

- **Sin `limit`**: comportamiento actual exacto (hoy hasta 1 000 filas, mismo orden).
- **Con `limit`**: el cuerpo sigue siendo un arreglo; el total de filas que cumplen los filtros (antes de paginar) viaja en la cabecera `X-Total-Count`. Cabecera `Access-Control-Expose-Headers: X-Total-Count` si hay CORS.
- `sort` solo acepta una **lista blanca** por listado (nunca interpolar el valor recibido en SQL); un valor no permitido se ignora (orden por defecto).
- Los filtros existentes (`q`, `status`, `from`, `to`, `contact_id`, etc.) funcionan igual y afectan el total.

Listados en alcance:
| Listado | Ruta | Columnas ordenables |
|---|---|---|
| Documentos de venta | `GET /api/sales/:type` | `number`, `date`, `due_date`, `contact_name`, `total`, `balance` |
| Documentos de compra | `GET /api/purchases/:type` | ídem |
| Contactos | `GET /api/contacts` | `name`, `identification`, `receivable`, `payable` |
| Productos | `GET /api/items` | `name`, `reference`, `price`, `quantity` |
| Pagos recibidos / realizados | `GET /api/payments/:direction` | `number`, `date`, `contact_name`, `amount` |

## 2. Resúmenes del lado del servidor (obligatorio)

Las tarjetas KPI de `Docs.tsx` hoy suman sobre **toda** la lista cargada; con páginas darían totales falsos. Por eso:

- `GET /api/sales/:type/summary` y `GET /api/purchases/:type/summary` aceptan **los mismos filtros** que el listado y devuelven `{count, total, paid, balance, overdue_count, overdue_balance, open_count, closed_count}` calculados en SQL sobre **todo** el conjunto filtrado.
- Los KPI de Docs (y los de Contactos/Items/Pagos si los tienen) pasan a leer estos resúmenes. Los pies de tabla ("N documentos listados · totales") también.
- La ruta `/summary` debe registrarse **antes** de `/:type/:id` para no confundirse con un id.

## 3. Interfaz

- Componente `DataTable` en `client/src/components/ui.tsx` (o archivo nuevo `DataTable.tsx`): cabeceras ordenables con `aria-sort`, indicador de orden, paginación (anterior/siguiente, "1–50 de 1 234", tamaño de página 25/50/100), estados de carga y vacío, scroll interno en móvil. Usa las clases existentes (`.table-wrap`, `.table`, `.btn`) y tokens; sin estilos en línea nuevos.
- `lib/api.ts`: añadir `api.getPage<T>(path)` que devuelve `{ rows: T[], total: number }` leyendo `X-Total-Count` (sin cambiar `api.get`).
- Migrar a `DataTable`: Facturas/Compras/Cotizaciones/Órdenes/NC/ND (`Docs.tsx` `DocList`), Contactos, Productos y Servicios, Pagos. El estado (página, orden, filtros) en la URL (`?page=2&sort=date&dir=desc`) para poder volver atrás/compartir.
- Debounce de 300 ms en los buscadores; al cambiar filtros se vuelve a la página 1.

## 4. Pruebas obligatorias

- Servidor (`node:test`): sin `limit` devuelve lo mismo que antes; con `limit/offset` devuelve la porción correcta y `X-Total-Count` exacto con filtros; `sort` válido ordena, inválido se ignora y **no permite inyección** (`sort=total;DROP TABLE...`); `/summary` coincide con la suma del listado completo para el mismo filtro.
- Con 1 000 documentos de prueba, el listado paginado responde en < 200 ms.
- Cliente: `npx tsc -b` limpio; barrido `client/e2e/sweep.mjs` 0 errores a 375 y 1366 px; verificación manual con `playwright-cli` de orden, paginación y que los KPI no cambian al cambiar de página.

## 5. Fuera de alcance

Listados de reportes, libro diario, catálogo de cuentas, scroll infinito.
