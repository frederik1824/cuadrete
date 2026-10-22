# Rendimiento y escalabilidad de CUÁDRATE.cloud

Fecha: 2026-10-21 · Rama: `feature/cuadrate-simple-advanced` · Continúa [ARQUITECTURA_ESCALABLE_CUADRATE.md](ARQUITECTURA_ESCALABLE_CUADRATE.md) y los informes de auditoría anteriores.
Fase: **solo diagnóstico, mediciones aisladas y diseño de pruebas**. No se modificó código, producción ni el VPS. **No se ejecutó ninguna prueba de carga sobre producción.**

> **Cómo leer las cifras.** Todo lo marcado «**medido**» se obtuvo en una máquina de desarrollo (Apple Silicon, disco local, sin red ni TLS), en un solo proceso, con bases temporales sintéticas. **No representan el VPS.** Lo marcado «**estimado**» sale de supuestos explícitos. Lo marcado «**sin medir**» necesita acceso al VPS o a un entorno equivalente.

## 0. Resumen ejecutivo

| | |
|---|---|
| **Hallazgo principal** | La carga actual es holgada, pero hay **cuatro defectos de diseño que escalan mal y se corrigen sin cambiar de arquitectura**: (1) `items` y `contacts` sin índices; (2) consultas de inventario sin `company_id` que recorren toda la tabla; (3) `journal_lines.entry_id` sin índice (cada edición/anulación de un documento borra un asiento con una búsqueda completa); (4) una **escritura de sesión por cada petición**. Además el reinicio tarda más conforme crecen las empresas. |
| **Cuello de botella estructural** | Un solo hilo y una sola base para todas las empresas: cualquier consulta lenta, reporte o respaldo detiene a todas. |
| **Capacidad** | Con los defectos corregidos, las estimaciones indican que un servidor pequeño cubre hasta ~500 empresas; entre 1.000 y 2.000 pesan el escritor único y los reportes; a 5.000 el modelo compartido de un solo proceso no es sostenible (ver el informe de arquitectura). |
| **Qué falta** | **Medir el VPS** (CPU, memoria, IOPS y latencia de sincronización a disco, red, contenedores) y ejecutar las pruebas de carga de §5 en un entorno aislado equivalente. |

## 1. Recursos del VPS: qué se pudo verificar

No hay acceso al VPS en esta fase (no se pidió ni se usó). Lo conocido viene de `docs/DESPLIEGUE_DOKPLOY.md` (medición documentada del 19/10/2026): Ubuntu 24.04, **1 vCPU, 3,8 GB de RAM, 48 GB de disco**, Dokploy + Traefik en los puertos 80/443, con unos 1,5 GB ya en uso por otros servicios y un límite planeado de 768 MB para el contenedor de CUÁDRATE.

| Pedido | Estado | Cómo se obtendrá (solo lectura, cuando se conceda acceso) |
|---|---|---|
| CPU y vCPU | Documentado: 1 vCPU | `lscpu`; carga: `uptime`, `top -b -n1`, `mpstat 1 5` |
| RAM y swap | Documentado: 3,8 GB; swap sin verificar | `free -m`, `swapon --show`, `vmstat 1 5` |
| Disco y espacio | Documentado: 48 GB; libre sin verificar | `df -h`, `df -i`, `du -sh /data` |
| IOPS y latencia de almacenamiento | **Sin medir** (dato crítico para esta base) | `fio` con escritura secuencial pequeña y `fsync` en un directorio temporal (simula confirmaciones de WAL), `iostat -x 1 5` |
| Ancho de banda | **Sin medir** | `iperf3` contra un punto externo y consulta de los límites del proveedor |
| Servicios activos | Dokploy + Traefik (documentado) | `systemctl list-units --type=service --state=running`, `docker ps` |
| Motor de base de datos | **SQLite** embebido (`node:sqlite`), WAL | — |
| Número de conexiones | **1** (conexión única síncrona); conexiones HTTP: `ss -s` | `ss -tn state established '( sport = :4000 )' | wc -l` |
| Uso de caché | `cache_size = -20000` (≈ 20 MB por conexión SQLite); caché de página del SO: `free -m` | `PRAGMA cache_size`, `PRAGMA page_count`; `free -m` |
| Colas de procesamiento | **No existen**: solo temporizadores dentro del proceso (recurrentes, recordatorios, respaldos, alertas, purga) | — |
| Consumo de contenedores | **Sin medir** | `docker stats --no-stream`, `docker inspect` (límites) |

Entre las mediciones de VPS, la **latencia de `fsync` es la más importante**: define cuántas confirmaciones por segundo soporta SQLite con `synchronous=FULL`.

## 2. Mediciones realizadas (desarrollo, aisladas)

Base temporal con 20 empresas de demostración y 7.500 facturas (una línea, con su asiento y movimiento), un proceso, llamadas en proceso (incluye Express y la lógica, **no** red ni TLS). Script en el directorio temporal de la sesión; nada del repositorio cambió.

| Medida | Resultado | Sentencias SQL/petición |
|---|---|---|
| Crear una factura (inventario + asiento) | mediana 1,66 ms · p95 2,06 ms · ≈ 556 por segundo | — |
| `GET /auth/me` | mediana 0,19 ms | **9** |
| `GET /sales/invoice?limit=25` | 0,31 ms · 6,2 KB | 5 |
| `GET /sales/invoice` (sin límite, 250 facturas) | 0,98 ms · **62 KB** (crece lineal) | 4 |
| `GET /contacts?type=client&limit=25` | 1,16 ms | 5 |
| `GET /items?limit=20` | 0,22 ms | 5 |
| `GET /reports/dashboard` | 1,20 ms | 16 |
| `GET /reports/receivables` | 0,93 ms · 45,6 KB | 4 |
| `GET /reports/dgii-607` | 1,98 ms · 57,5 KB | 4 |
| Mismo listado tras **triplicar** las facturas de otras empresas | 0,31 → 0,27 ms | 5 |
| Registro de empresa / inicio de sesión | 41 ms / 38 ms (hash de contraseña) | — |
| Memoria del proceso tras la carga | ≈ 380 MB (RSS) | — |
| Tamaño en disco | ≈ 140 KB de datos iniciales por empresa de demostración y ≈ **0,7 KB por factura** de una línea (≈ 2–3 KB una típica) | — |
| `VACUUM INTO` de 235 MB | 448 ms con el hilo **totalmente bloqueado** | — |
| Confirmación (commit) frente a lectura en SQLite | 24× con `synchronous=FULL` (42 µs frente a 1,8 µs en esta máquina) | — |
| **Arranque** (migraciones + recorrido de todas las empresas) | ≈ 0,2–0,4 s con 0 empresas · ≈ **0,75 s con 300** · ≈ **2,7 s con 700** (crece más que linealmente) | — |

**Lectura:** a esta escala los tiempos de servicio son de milisegundos y los listados paginados escalan bien con los datos de otras empresas (los índices por empresa funcionan). Lo que sigue, medido a mayor escala con datos sintéticos, muestra dónde dejan de funcionar.

## 3. Hallazgos de código y consulta

### PF-1 — `items` y `contacts` sin ningún índice (Alto)
- **Evidencia:** `EXPLAIN QUERY PLAN` muestra `SCAN items` y `SCAN contacts` en 22 consultas de rutas de uso diario (p. ej. `catalog.js:171,608,609,761`, `pos.js:95,241,251`, `pos-extra.js:187`, `notifications.js:136`, `import-center.js:121-222`, `ecf.js:306`, `dgii.js:18`); no existe ningún índice con `company_id` en esas dos tablas (solo la clave primaria).
- **Medido (500.000 ítems sintéticos):** una consulta de las 500 filas de una empresa tarda **27–29 ms** sin índice y **1–3 ms** con `(company_id, active, name)` o `(company_id, reference)`. Cada pantalla de factura, POS, búsqueda y las alertas de inventario bajo la ejecutan. En un solo hilo, cada milisegundo es tiempo en que nadie más es atendido.
- **Escala estimada:** el costo crece con el total de ítems de **todas** las empresas (≈ 150 ms por consulta con 2,5 millones de ítems).
- **Solución:** índices `items(company_id, active, name)`, `items(company_id, reference)`, `contacts(company_id, …)` según las consultas reales (ver §6, O1). **Riesgo:** bajo (índices aditivos); requiere tu aprobación por ser un cambio de esquema.

### PF-2 — Consultas de inventario sin `company_id` (Alto)
- **Evidencia:** `lib.js:145` y `lib.js:172` (`… FROM inventory_movements WHERE item_id=?`) no pueden usar los índices `(company_id, item_id)` / `(company_id, item_id, warehouse_id)`; el plan es `SCAN inventory_movements`. Se ejecutan por cada línea de documento que mueve inventario (verificación de existencia y recálculo de la cantidad).
- **Medido (1.000.000 de movimientos sintéticos):** **46 ms por consulta** frente a **1,5 ms** con un índice por `item_id`.
- **Solución:** añadir `AND company_id=?` a esas consultas (usan los índices existentes; sin cambio de esquema). **Riesgo:** bajo; cubrir con las pruebas de inventario existentes.

### PF-3 — `journal_lines.entry_id` sin índice y 118 claves foráneas sin índice (Alto/Medio)
- **Evidencia:** `journal_lines.entry_id → journal_entries (ON DELETE CASCADE)` no tiene índice que empiece por esa columna; lo mismo ocurre en **118 claves foráneas** (p. ej. `payment_allocations.sales_doc_id`, `purchase_doc_id`, `sales_docs.contact_id`/`warehouse_id`, `inventory_movements.item_id`, `bank_transactions.account_id`, `advance_applications.sales_doc_id`).
- **Medido (900.000 líneas de asiento):** borrar **un** asiento (lo que hace `post()` al editar o anular cualquier documento y al anular un pago) tarda **70 ms** sin índice y **2 ms** con `journal_lines(entry_id)`. El tiempo crece con el total de líneas de todas las empresas.
- **Solución:** crear índices para las claves foráneas de las rutas calientes (prioridad: `journal_lines(entry_id)`, `payment_allocations(sales_doc_id|purchase_doc_id)`, `sales_docs(contact_id)`/`(recurring_id)`, `purchase_docs(related_id)`, `advance_applications(sales_doc_id|purchase_doc_id)`, `bank_transactions(account_id)`), medidos antes y después. **Riesgo:** bajo (aditivos; algo más de espacio y de costo de escritura); aprobación por esquema.

### PF-4 — Una escritura de sesión por petición y 9 sentencias de autenticación (Alto, VPS sin medir)
- **Evidencia:** `routes/auth.js:362-376`: cada petición autenticada hace 2 `SELECT` y un `UPDATE sessions SET expires_at=…` (confirmación a disco), y luego se resuelven permisos y perfil con más consultas (`GET /auth/me` = 9 sentencias).
- **Consecuencia (estimada):** con la carga de §4, **≈ 225 confirmaciones por segundo a 5.000 empresas frente a ≈ 5 escrituras de negocio**, es decir, ~40× la carga de escritura necesaria; en un disco virtualizado con `fsync` de 1–10 ms esa sola operación puede saturar el servidor antes que el CPU. En esta máquina la confirmación cuesta 24× una lectura (en VPS, **sin medir**, suele ser mayor).
- **Solución:** renovar la sesión solo si pasaron ≥ N minutos desde la última renovación (p. ej. 5), y guardar en memoria (TTL 30–60 s con invalidación al cambiar rol, perfil o estado del usuario) el resultado de permisos/perfil. **Riesgo:** bajo-medio (cuidar la revocación inmediata; hay pruebas de sesiones y permisos).

### PF-5 — Reinicio con indisponibilidad creciente (Medio)
- **Evidencia/medido:** `index.js:44-48` migra y recorre **todas** las empresas (`ensureDefaults`, `ensureLedger`, `migrateSecrets`) antes de empezar a escuchar: **0,75 s con 300 empresas y 2,7 s con 700** (crecimiento superlineal, probablemente por los recorridos sin índice de PF-1). Extrapolación **no medida**: decenas de segundos a miles de empresas; el servicio no responde durante ese lapso en cada despliegue/reinicio.
- **Solución:** hacer esas tareas **solo en el alta** de la empresa y en migraciones versionadas, y arrancar a escuchar antes de las tareas largas. **Riesgo:** medio (lógica de arranque; cubrir con pruebas de aprovisionamiento).

### PF-6 — Procesos bloqueantes y operaciones sin paginación (Medio)
- **Bloqueantes en el hilo único:** respaldo `VACUUM INTO` (448 ms/235 MB, proporcional al tamaño), cifrado de respaldo que carga el archivo completo (`fs.readFileSync`), generación de reportes y exportaciones en memoria (CSV/XLSX/PDF), el trabajo de recordatorios que recorre empresas en serie, importaciones grandes (cuerpos JSON de hasta 5 MB procesados en el mismo hilo) y la firma/envío e-CF.
- **Sin paginación:** `GET /sales/invoice` sin `limit` devuelve todo (62 KB por 250 facturas → ≈ 1,2 MB por 5.000); `receivables`, `payables`, `dgii-606/607` devuelven la respuesta completa (ya señalado en `docs/RENDIMIENTO_RESULTADOS.md`: P6 no implementado). El contrato de paginación existe (`limit` y `X-Total-Count`), pero el valor por defecto sigue siendo «todo».
- **Solución:** paginar por defecto con tope duro, hilos de trabajo (`worker_threads`) para reportes/exportaciones/respaldo y envío en flujo (streaming). **Riesgo:** medio (cambia contratos de listados; preservar el cliente actual).

### PF-7 — Consultas N+1 y repetitivas (Medio, sin hallazgo de N+1 clásico)
- **Medido:** los listados y el panel hacen un número constante de sentencias (4–16) con 25 filas: **no se observó N+1 por filas** en esos endpoints.
- **Consultas correlacionadas que dependen de índices (riesgo de N+1 en SQL):** `catalog.js:245` (saldo por contacto con subconsultas por fila), `accounting.js:151` (suma de líneas por asiento), `recurring.js:103` (conteos por recurrencia), `catalog.js:395` (saldo bancario por cuenta). Se vuelven lentas por PF-1/PF-3 y no por su forma.
- **Repetitivas por petición:** autenticación y permisos (PF-4); el cliente ya cachea 60 s catálogos pequeños, el servidor no.

### PF-8 — Puntos de saturación de la base (resumen)
Escritor único; sincronización a disco por confirmación (PF-4); recorridos completos (PF-1 a PF-3); respaldo bloqueante (PF-6); arranque (PF-5); sin `busy_timeout` ni `BEGIN IMMEDIATE` si se añadiera otro proceso (ver integridad, IF-10); límite global de peticiones por IP de 2.400/min (`index.js:73`) que afecta a oficinas tras una misma IP y que **impide** una prueba de carga desde un solo origen.

### PF-9 — Memoria (Bajo-Medio, sin medir en contenedor)
RSS ≈ 380 MB en la carga de desarrollo con 7.500 facturas; caché SQLite de 20 MB; el límite planeado del contenedor es de 768 MB. Operaciones que cargan todo en memoria (cifrado de respaldos, exportaciones, XLSX, importaciones de 5 MB) pueden provocar fallo por memoria con bases o reportes grandes. **Sin medir** bajo carga real.

## 4. Escenarios de simulación (para 100, 500, 1.000, 2.000 y 5.000 empresas)

**Supuestos (todos estimados; deben calibrarse con la telemetría real de los primeros clientes):** A1: 40 % de las empresas registradas están activas por día. A2: en la hora pico está conectado el 25 % de las activas con 1,5 usuarios cada una (usuarios concurrentes ≈ 0,15 × registradas). A3: una pantalla genera ~6 llamadas y un usuario cambia de pantalla cada ~20 s (0,3 peticiones/s por usuario). A4: 20 facturas por día por empresa activa, concentradas ×3 en el pico, con un pago por factura. A5: 3 % de las peticiones son reportes. A6: 85 % de las peticiones son lecturas. A7: un 10 % de las empresas son de punto de venta con ráfagas de hasta 10 ventas por minuto por caja. A8: capacidad por vCPU de VPS de **100 a 400 peticiones/s** mixtas (las mediciones de desarrollo dan 500–2.000/s en proceso, con un factor de 3 a 5× por VPS más HTTP/TLS; **sin medir**).

| Empresas registradas | Activas por día | Usuarios concurrentes (pico) | Peticiones/s (pico) | Lecturas/s | Escrituras de negocio/s (pico) | Confirmaciones/s hoy (con sesión por petición) | Reportes/s | Facturadores simultáneos (≈ 30 % de los conectados) |
|---|---|---|---|---|---|---|---|---|
| 100 | 40 | 15 | ~5 | ~4 | ~0,1 | ~5 | ~0,1 | ~5 |
| 500 | 200 | 75 | ~22 | ~19 | ~0,5 | ~22 | ~0,7 | ~23 |
| 1.000 | 400 | 150 | ~45 | ~38 | ~1,1 | ~46 | ~1,4 | ~45 |
| 2.000 | 800 | 300 | ~90 | ~77 | ~2,2 | ~92 | ~2,7 | ~90 |
| 5.000 | 2.000 | 750 | ~225 | ~190 | ~5,5 | ~230 | ~6,8 | ~225 |

**Veredicto estimado por escenario (con los defectos de §3 corregidos / sin corregir):**

| Escenario | CPU (estimado) | Con PF-1 a PF-4 sin corregir | Con PF-1 a PF-4 corregidos |
|---|---|---|---|
| 100 | < 5 % de un vCPU | Sin problema | Sin problema |
| 500 | ~10–25 % | Probable degradación al crecer los datos (consultas de 5–30 ms) y reinicios de ~1–2 s | Sin problema |
| 1.000 | ~25–50 % | Riesgo en picos y reportes; reinicios de varios segundos; escritura de sesión relevante | Aceptable en un servidor de 4 vCPU, con riesgo por escritor único |
| 2.000 | ~50–90 % de un vCPU | **No recomendable** | Límite del modelo compartido; conviene empezar la Etapa 2 |
| 5.000 | > 100 % de un vCPU (3–4 vCPU) | **No viable** | Requiere varios procesos/servidores (ver arquitectura) |

(Estos porcentajes salen de dividir las peticiones/s por la capacidad supuesta en A8; son una guía, no resultados.)

## 5. Pruebas de carga recomendadas (k6 o alternativas)

**Regla:** solo contra un **entorno aislado equivalente** al VPS (mismas vCPU/RAM/disco y la misma imagen) con **datos sintéticos**; nunca contra producción.

### 5.1 Herramientas
- **k6** (recomendada): escenarios con tasa de llegada constante, umbrales de aceptación, salida a JSON/Grafana. Alternativas compatibles: `autocannon` (rápida, para el microbenchmark de un endpoint), `wrk`/`oha`, Artillery o Locust. Para la latencia de disco: `fio`. Para el hilo único: `perf_hooks.monitorEventLoopDelay()` y `node --cpu-prof`.

### 5.2 Preparación de datos y entorno
1. **Generador de datos sintético** que cree N empresas con M documentos cada una (a partir del registro de la aplicación o directamente en la base, nunca con datos reales); tres perfiles: pequeña (200 facturas), mediana (5.000), grande (100.000) y una distribución 80/15/5.
2. **Límite de peticiones por IP** (`index.js:73-74`, 2.400/min y 60/min en `/auth`): para la prueba hay que poder configurarlo (variable de entorno **solo en el entorno de prueba**) o repartir el origen en varias IP; si no, el límite enmascara los resultados (así ocurrió en las mediciones de §2 hasta rotar IP).
3. `ALLOW_DEMO_REGISTER`, SMTP simulado y DGII simulada (`fetch` de prueba) para que la carga no envíe correos reales.
4. Monitoreo durante la prueba: `docker stats`, `iostat -x`, `vmstat`, retraso del bucle de eventos, p50/p95/p99 por ruta, tamaño del WAL, tiempo de `PRAGMA wal_checkpoint`.

### 5.3 Escenarios
| Prueba | Descripción | Qué responde | Criterio de éxito (propuesto) |
|---|---|---|---|
| **Humo** | 1 usuario, flujo completo (login → factura → pago → reporte) | El flujo funciona | 0 errores |
| **Línea base** | 10 usuarios 10 min | Referencia limpia | p95 lecturas < 150 ms; escrituras < 300 ms |
| **Carga por escenario** | Tasa constante de las peticiones/s de §4 (100…5.000 empresas) con la mezcla 85 % lecturas, 3 % reportes, escrituras de factura y pago | Cabe el escenario | p95 < 300 ms lecturas y < 600 ms escrituras; errores < 1 %; CPU < 70 %; retraso del bucle < 50 ms |
| **Crecimiento de datos** | La misma carga con bases de 100, 1.000, 2.500 y 5.000 empresas | Degradación por tamaño total (PF-1 a PF-3) | La latencia no crece más de 2× entre 100 y 5.000 empresas |
| **Estrés** | Subir la tasa hasta que p95 > umbral o aparezcan errores | Techo del servidor | Punto de quiebre y recuperación al bajar la carga |
| **Picos** | Ráfaga de 5× durante 2 min (cierre de mes, ráfaga de POS) | Elasticidad | Sin errores 5xx; recuperación < 1 min |
| **Resistencia** | Carga media 4–8 h | Fugas de memoria, crecimiento del WAL, desfase | RSS estable; WAL acotado |
| **Reportes pesados** | Reportes grandes (607/606, cuentas por cobrar) durante carga normal | «Vecino ruidoso» en el hilo único | El p95 de las demás peticiones no sube > 50 % |
| **Facturación simultánea** | N cajeros POS y N facturadores a la vez | Contención de escritura | Sin duplicados de numeración; conciliación sin hallazgos al final |
| **Respaldo bajo carga** | Respaldo durante la carga | Bloqueo del hilo (PF-6) | Pausa máxima < 200 ms |
| **Reinicio** | Reinicio con 1.000/5.000 empresas | Indisponibilidad (PF-5) | Tiempo hasta primera respuesta < 10 s |
| **Fallos** | Disco lento (`ionice`/limitación), red caída hacia SMTP/DGII | Degradación elegante | Sin pérdida de datos; tiempos límite efectivos |

### 5.4 Esqueleto de k6 (referencia; no se ha ejecutado)
```javascript
import http from 'k6/http';
import { check, sleep } from 'k6';
export const options = {
  scenarios: {
    mixto: { executor: 'constant-arrival-rate', rate: 45, timeUnit: '1s', duration: '10m', preAllocatedVUs: 150, maxVUs: 400 },
  },
  thresholds: { http_req_failed: ['rate<0.01'], 'http_req_duration{tipo:lectura}': ['p(95)<300'], 'http_req_duration{tipo:escritura}': ['p(95)<600'] },
};
export function setup() { /* iniciar sesión de N usuarios sintéticos y devolver sus tokens */ }
export default function (data) {
  const u = data.users[__VU % data.users.length];
  const h = { headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' } };
  const r = Math.random();
  if (r < 0.85) http.get(`${__ENV.BASE}/api/sales/invoice?limit=25`, { ...h, tags: { tipo: 'lectura' } });
  else if (r < 0.88) http.get(`${__ENV.BASE}/api/reports/receivables`, { ...h, tags: { tipo: 'lectura' } });
  else http.post(`${__ENV.BASE}/api/sales/invoice`, JSON.stringify(u.factura), { ...h, tags: { tipo: 'escritura' } });
  sleep(1);
}
```

## 6. Optimizaciones propuestas (conservan diseño visual, animaciones y transiciones)

Todas son de servidor y base de datos; **ninguna cambia la interfaz, los estilos, las animaciones ni las transiciones**. La paginación solo reduce lo que el servidor devuelve cuando el cliente ya lo solicita con `limit`.

| P | Optimización | Cubre | Ganancia (medida/estimada) | Esfuerzo | Riesgo | Autorización especial |
|---|---|---|---|---|---|---|
| O1 | Índices para `items`, `contacts`, `journal_lines(entry_id)` y claves foráneas calientes | PF-1, PF-3 | Medida: 10–27× en consultas de ítems; 35× en borrado de asientos | Bajo | Bajo | **Sí** (esquema aditivo) |
| O2 | `company_id` en las consultas de inventario de `lib.js` | PF-2 | Medida: ~30× en esas consultas | Bajo | Bajo | No |
| O3 | Renovar la sesión cada ≥ 5 min y cachear permisos/perfil (30–60 s con invalidación) | PF-4 | Estimada: −90 % de confirmaciones a disco y de sentencias por petición | Bajo-medio | Bajo-medio (revocación) | No |
| O4 | Paginar por defecto con tope duro en listados y reportes; mantener los totales por `X-Total-Count` | PF-6 | Respuestas de 1 MB → decenas de KB | Medio | Medio (contrato) | No (con pruebas de cliente) |
| O5 | Reportes, exportaciones y respaldo en `worker_threads` y envío en flujo | PF-6, PF-9 | Fin del bloqueo del hilo principal | Medio | Medio | No |
| O6 | Arranque: tareas por empresa solo en el alta o migración; escuchar antes | PF-5 | Arranque de segundos en lugar de minutos | Medio | Medio | No |
| O7 | Límite de peticiones configurable y por usuario/empresa | PF-8 | Pruebas válidas; oficinas tras una misma IP | Bajo | Bajo | No |
| O8 | Compresión y estáticos en Traefik (`DISABLE_COMPRESSION=1`) | Carga de CPU | Estimada: liberar CPU de la app | Bajo | Bajo | Configuración del VPS |
| O9 | Ajustes de SQLite: `busy_timeout`, `wal_autocheckpoint`, `cache_size` por carga; **mantener `synchronous=FULL`** (decisión de durabilidad ya documentada) | PF-8 | Marginal; estabilidad | Bajo | Bajo-medio | No |
| O10 | Telemetría: histograma de duración por ruta, retraso del bucle de eventos, registro de consultas > 50 ms, métrica de manijas/WAL (endpoint protegido) | Medir | Habilita las pruebas y el tablero | Medio | Bajo | No |
| O11 | Imágenes/logos fuera de la base | Tamaño y respaldos | Menor base y respaldos | Alto | Medio | **Sí** (migración de datos) |
| O12 | Preparar el cambio a archivos por empresa (Etapa 1–3 del informe de arquitectura) | Escala ≥ 1.000 | Aislamiento de recursos y de escritores | Alto | Medio | **Sí** |

**Orden recomendado:** O2 → O1 → O3 → O10 → O7 → O6 → O4 → O5 → O9 → O8 → (O11, O12 según crecimiento). O1, O2 y O3 cierran PF-1 a PF-4 con poco esfuerzo; O10 y O7 permiten medir de verdad.

## 7. Requisitos estimados de infraestructura por escenario

Estimados con los supuestos de §4 y A8; **no son mediciones**. Se asume el modelo actual (un proceso) con O1–O3 aplicados hasta 1.000 empresas y los modelos por shards del informe de arquitectura desde 2.000.

| Escenario | vCPU | RAM | Disco (datos + WAL; sin copias) | Disco: requisito de sincronización | Servidores |
|---|---|---|---|---|---|
| 100 | 1–2 | 2–4 GB | 5–10 GB | cualquier disco estándar | 1 |
| 500 | 2–4 | 4–8 GB | 10–40 GB | ≥ 500 confirmaciones/s con `fsync` (medir) | 1 |
| 1.000 | 4 | 8 GB | 20–80 GB | ≥ 1.000 confirmaciones/s (NVMe recomendado) | 1 (con riesgo por escritor único) |
| 2.000 | 4–8 | 8–16 GB | 40–160 GB | NVMe; réplica continua | 2–3 (shards + control) |
| 5.000 | 4–8 por shard | 8–16 GB por shard | 100–400 GB entre shards | NVMe; réplica continua | 6–8 (shards + control + en espera) |

Memoria de aplicación: 0,5–1 GB por proceso más el caché de páginas del sistema (idealmente del tamaño de los datos activos). Copias de seguridad: además del disco, ver el informe de respaldos (en copias completas, 28 copias; con réplica continua mucho menos). Los costos mensuales por escenario están en `ARQUITECTURA_ESCALABLE_CUADRATE.md` §6.

## 8. Qué no se verificó

- **El VPS entero** (CPU, memoria, swap, IOPS y latencia de `fsync`, ancho de banda, servicios, contenedores): sin acceso; solo datos documentados.
- **Red y TLS:** las mediciones son en proceso, sin red ni TLS ni Traefik.
- **Concurrencia real** (múltiples conexiones simultáneas) y cargas sostenidas: no se ejecutaron; no se midió retraso del bucle de eventos bajo carga.
- **Escalas altas con el esquema real completo:** las mediciones a 500.000 ítems, 1 millón de movimientos y 900.000 líneas de asiento usaron tablas sintéticas con el esquema real pero sin el resto de la carga; el efecto en producción dependerá de la distribución de datos.
- **Cliente (navegador):** no se midió el rendimiento de la interfaz ni el costo de las llamadas por pantalla.
- **Memoria bajo carga** en el contenedor con límite de 768 MB.
- **Los supuestos de §4** (porcentaje de activas, concurrencia, mezcla de peticiones) son estimaciones sin datos de uso real.

## 9. Pendiente de tu autorización

Esta fase terminó en diagnóstico, mediciones aisladas y diseño. Lo que más conviene primero, por tener ganancia medida y riesgo bajo: **O2, O1, O3, O10 y O7**. O1 (índices) es un cambio de esquema aditivo y necesita tu aprobación específica; las demás son de código. Para cada una preparo la instrucción técnica con criterios de aceptación y medición antes/después, la delego a Codex y reviso su diff y sus pruebas antes de aprobar. **Medir el VPS** (§1) y ejecutar las pruebas de §5 en un entorno aislado equivalente requieren que me des acceso de solo lectura al VPS o un entorno de pruebas.
