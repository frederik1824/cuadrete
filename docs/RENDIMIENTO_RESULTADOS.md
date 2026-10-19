# Resultados de rendimiento

Medición de 16/10/2026 en `.worktrees/perf`, con 60.000 facturas, ~120.000 líneas/movimientos, 5.000 clientes y 5.000 productos. Las cifras posteriores de API se obtuvieron ejecutando Express `app.handle` en proceso porque el sandbox deniega la apertura de conexiones a `localhost`; por eso no miden latencia de red ni headers de transferencia. La columna anterior reproduce los valores registrados por la auditoría del spec.

| Ruta/medida | Antes (spec) | Después (medido) | Meta | Estado |
|---|---:|---:|---:|---|
| `GET /reports/dashboard` | >90 s | 0,147 s, 1.899 B | <300 ms | Cumplida en ejecución en proceso |
| `GET /contacts?type=client&limit=25` | 21–23 s (sin límite) | 0,002 s, 10.452 B | <150 ms, <100 KB | Cumplida; ahora incluye límite explícito |
| `GET /contacts/summary?type=client` | 70 s | 0,011 s, 77 B | <150 ms | Cumplida |
| `GET /subscription` | 25 ms | 0,002 s, 620 B | <10 ms, sin escritura repetida | Tiempo cumplido; `persistEvaluation` evita UPDATE sin cambios |
| `GET /reports/receivables` | 1,5 MB | 0,019 s, 1.511.729 B | primera página <500 ms | Latencia cumplida; paginación/exportación no implementadas |
| `GET /reports/dgii-607` | 0,43 s, 10,6 MB | 0,388 s, 10.664.101 B | primera página <500 ms | Tiempo cumplido; respuesta sigue completa |
| `GET /items?limit=20` | catálogo completo | 0,002 s, 9.811 B | búsqueda <150 ms | API medida; formulario limita precarga a 20 y busca remoto |
| Recursos estáticos | sin compresión, `max-age=0` | build reporta 20,68 KB gzip para CSS inicial y 88,56 KB para JS inicial | comprimidos; segunda visita sin descargar assets | Middleware/políticas añadidos; no se verificó por HTTP debido al sandbox |
| Abrir «Nueva factura» | ~13 llamadas | no medido en navegador | ≤6, cada una <100 KB | No alcanzada; el trabajo solo recortó contactos e ítems completos |
| Bundle inicial | index 327 KB + React 166 KB + charts 394 KB | index 328 KB + React 166 KB; Dashboard ahora es lazy; charts 394 KB | reducir primera carga | Parcial; dashboard usa gráficas y su visita aún solicita el chunk de charts |

## Cambios realizados

- P1: índices por empresa, contacto, estado, vencimiento, ciclo de suscripción, líneas, inventario, pagos, bancos y diario; `ANALYZE`, `PRAGMA optimize`, cache SQLite y almacenamiento temporal en memoria. La prueba `server/test/perf-indexes.test.js` genera 5.000 facturas y comprueba planes indexados.
- P2: consumo de suscripción usa rangos indexables sobre `created_at` con respaldo para filas históricas nulas; la evaluación solo persiste cuando cambia el estado/gracia.
- P3: combos de factura precargan 20 clientes/productos y consultan el servidor con debounce de 200 ms; al editar, los registros seleccionados se cargan por ID.
- P4: gzip nativo para JSON/HTML y estáticos mayores de 1 KiB, controlable con `DISABLE_COMPRESSION=1`; assets hash con caché inmutable e `index.html` con `no-cache`. Se documentó el despliegue.
- P5: deduplicación y caché por sesión de 60 segundos para catálogos, suscripción, tours y estado legal; las escrituras invalidan la caché. Dashboard se carga de forma diferida.

## Trabajo pendiente y límites de esta ejecución

- P3 no fue extendido a todos los combos fuera de `DocForm` (POS, pagos y formularios recurrentes aún requieren migración); tampoco se midió el número real de solicitudes desde navegador.
- P5 no incluye una prueba de caché stale-while-revalidate con actualización en vivo y no divide los gráficos dentro del propio Dashboard.
- P6 no se implementó: receivables, payables y DGII siguen formando la respuesta completa en memoria; CSV/TXT/XLSX no se cambiaron a streaming. Se conservó el contrato existente, pero las metas de tamaño/paginación no se cumplen.
- La creación de la base se realizó por el handler de Express (`app.handle`) ya que la apertura de TCP local fue denegada por el entorno. `scripts/make-stress-db.sh` generó la copia de estrés a partir de esa empresa de prueba. El sandbox tampoco permite actualizar `.git/worktrees/perf/index.lock`, así que estos cambios no pudieron quedar en commits durante esta ejecución.
- El requisito de medir las mismas rutas por `curl` antes/después y verificar caché/compresión sobre una conexión HTTP no se pudo satisfacer por la restricción de red del sandbox. No se tocó `server/devs_erp.db` ni el puerto 4000.

`cache_size=-20000` reserva aproximadamente 20 MiB por conexión SQLite y `temp_store=MEMORY` puede elevar el uso de memoria en ordenamientos grandes. No se cambió `synchronous`: conservar WAL con su nivel actual evita debilitar la durabilidad de operaciones contables. `PRAGMA optimize` se ejecuta al iniciar la base y en el cierre ordenado del servidor.

## Verificación independiente por HTTP real (Claude, 16/10/2026)

El entorno de Codex no permitía abrir conexiones locales, así que se verificó aparte con un servidor real sobre una base nueva de 60 000 facturas
(`scripts/make-stress-db.sh`) y `curl` con `accept-encoding: gzip`.

| Medida | Antes | Después |
|---|---:|---:|
| `GET /reports/dashboard` | > 90 s | 0.12 s |
| `GET /contacts?type=client&limit=25` | 21–23 s | 0.003 s, 0.7 KB |
| `GET /contacts/summary` | 70 s | 0.013 s |
| `GET /subscription` | 25 ms | 2 ms |
| `GET /reports/receivables` | 1.5 MB | 0.03 s, 125 KB comprimido |
| `GET /reports/dgii-607` | 10.6 MB | 0.42 s, 145 KB comprimido |
| JS principal de la primera carga | 306 KB | 84 KB comprimido |
| "Nueva factura": llamadas / mayor respuesta | ~13 / 2.4 MB | 14 / 34 KB (lista de precios) |

Correcciones hechas en esta verificación:

- **La compresión escrita a mano de Codex dejaba colgadas las peticiones de `/assets/*` cuando el navegador enviaba `accept-encoding: gzip`** (el sitio no habría cargado).
  Se reemplazó por el paquete estándar `compression` (1.8.1, versión exacta); se comprobó que el archivo descomprimido es idéntico al original.
- `index.html` (fallback de la SPA) se envía con `root: dist`, para que no falle si la ruta contiene un directorio oculto.

Pendiente (no cumplido): P6 (paginar receivables/payables/607 en servidor y exportación en streaming; hoy solo se reduce el tamaño por gzip), migrar a búsqueda remota los
buscadores de POS, pagos y recurrentes, y reducir las 14 llamadas de "Nueva factura" (la lista de precios de 5 000 productos pesa 34 KB y se pide completa).
