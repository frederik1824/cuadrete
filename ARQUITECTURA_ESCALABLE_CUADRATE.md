# Arquitectura de datos escalable para CUÁDRATE.cloud (100 a 5.000 empresas)

Fecha: 2026-10-21 · Rama: `feature/cuadrate-simple-advanced` · Continúa [AUDITORIA_GENERAL_CUADRATE.md](AUDITORIA_GENERAL_CUADRATE.md), [SEGURIDAD_MULTITENANT_CUADRATE.md](SEGURIDAD_MULTITENANT_CUADRATE.md), [INTEGRIDAD_FINANCIERA_CUADRATE.md](INTEGRIDAD_FINANCIERA_CUADRATE.md) y [BACKUP_DISASTER_RECOVERY_CUADRATE.md](BACKUP_DISASTER_RECOVERY_CUADRATE.md).
Fase: **solo análisis y diseño**. No se creó ninguna base en producción, no se modificó la arquitectura actual ni se tocó el VPS. Las mediciones se hicieron en una base temporal sintética en una máquina de desarrollo (no en el VPS) y se distinguen de las estimaciones.

## 0. Resumen ejecutivo

**Recomendación:** una **arquitectura híbrida por etapas** (Modelo C) con una **base de control central** (registro de empresas, usuarios, suscripciones, facturación de plataforma) y **datos de cada empresa en su propio archivo SQLite** (varios archivos por servidor), distribuidos en **«shards»** (servidores) según carga, con la posibilidad de mover una empresa entre servidores y de dedicar un servidor a una empresa grande. No es una migración inmediata: las etapas 0 y 1 no mueven datos (§9). PostgreSQL queda como **ruta alternativa con criterios de decisión explícitos** (§8), no como requisito.

**Por qué (resumen):**
1. El cuello de botella demostrado hoy no es «SQLite» sino el **diseño de un solo escritor y un solo proceso compartido por todas las empresas** más tres defectos corregibles: índices ausentes en `items`/`contacts`, consultas de inventario sin `company_id` y una **escritura de sesión en cada petición** (§2).
2. **Una base por empresa** da: recuperación individual trivial (restaurar un archivo), reversión de migraciones por empresa, aislamiento que ya no depende de un `WHERE company_id` en cada consulta (reduce el impacto de errores como los de la auditoría multiempresa), escritores independientes y colocación de empresas grandes en servidores propios.
3. Costo: complejidad nueva (registro de empresas, orquestación de migraciones, reportes de plataforma entre archivos, respaldos de miles de archivos). Es manejable porque **casi todo el acceso a datos pasa por cuatro funciones** (`get/all/run/insert/tx`: 1.258 llamadas; solo ~13 usos directos de la conexión fuera de `db.js`), de modo que el cambio de conexión por solicitud es mecánico y acotado.

**No se asume** que 2.000 bases necesiten 2.000 servidores (a 2.000 empresas bastan unos pocos servidores con cientos de archivos cada uno), **ni** que una base compartida sea inherentemente insegura, **ni** que una base por empresa elimine los riesgos (sigue habiendo IDOR/permisos, errores de resolución de empresa, fallas de respaldo y de migración).

## 1. Estado actual (evidencia)

| Aspecto | Hoy |
|---|---|
| Motor y topología | **Una** base SQLite compartida (`node:sqlite`, WAL, `synchronous` por defecto) en **un** proceso Node y **un** VPS (documentado: 1 vCPU, 3,8 GB de RAM, 48 GB de disco; sin verificar hoy) |
| Aislamiento | Por convención: `company_id` en 56 de 82 tablas y `req.cid` derivado de la sesión; 24 tablas hijas sin `company_id` |
| Acceso a datos | `db.js` exporta una conexión única y los ayudantes `get/all/run/insert/tx`; 39 archivos importan `db.js`; 1.258 llamadas a ayudantes; 6 archivos usan la conexión directa (`backup.js`, `secrets.js`, `ledger.js`, `index.js`, `routes/delivery.js`, `alerts.js`) |
| Esquema | Migraciones en el arranque (`addColumn`, `CREATE … IF NOT EXISTS`), sin versionado; en cada inicio se recorren todas las empresas (`ensureDefaults`, `ensureLedger`) |
| Datos globales | Sesiones, usuarios (correo único global), planes, suscripciones, pagos de plataforma, tickets de soporte, reseñas, auditoría de plataforma, respaldos |
| Tareas programadas | En el mismo proceso: respaldos, alertas, recurrentes, recordatorios, ciclos de suscripción, purga |

## 2. Qué limita la escala hoy (medido y estimado)

**Mediciones** (máquina de desarrollo Apple Silicon, un proceso, sin red ni TLS, base temporal de 7.500 facturas en 20 empresas; **no** representan el VPS):

| Medida | Resultado |
|---|---|
| Crear una factura (con inventario y asiento) | mediana 1,7 ms; ~550/s en un proceso |
| `GET /sales/invoice?limit=25` | mediana 0,3 ms (5 sentencias SQL) |
| `GET /reports/dashboard` | mediana 1,2 ms (16 sentencias) |
| Listado de facturas sin `limit` | 62 KB con 250 facturas (crece lineal) |
| Latencia del listado al **triplicar** los datos ajenos | 0,31 → 0,27 ms (los índices por empresa escalan) |
| Registro de una empresa / inicio de sesión | ~41 ms / ~38 ms (hash de contraseña) |
| Memoria del proceso tras la carga | ~380 MB (RSS) |
| `VACUUM INTO` de 235 MB | 448 ms con el hilo bloqueado por completo |
| Escritura (commit) frente a lectura en SQLite | 24× (`synchronous=FULL`) en esta máquina; en discos de VPS suele ser mucho mayor (**sin medir**) |

**Hallazgos de escala (todos con evidencia, ver el informe de rendimiento):**
- **`items` y `contacts` no tienen ningún índice propio:** cada consulta recorre la tabla de **todas** las empresas. Medido con datos sintéticos: **27–29 ms por consulta con 500.000 ítems** frente a 1–3 ms con índice (10 a 27×). Con un solo hilo, eso es tiempo en el que ninguna empresa es atendida.
- **Inventario sin `company_id`:** `lib.js:145,172` (`WHERE item_id=?`) no puede usar los índices existentes `(company_id, item_id…)` y recorre `inventory_movements`: **46 ms por consulta con 1 millón de movimientos** frente a 1,5 ms con índice; se ejecuta varias veces por línea de factura.
- **Una escritura de sesión por petición** (`auth.js:369`): cada solicitud autenticada confirma una transacción (sincronización a disco). En las estimaciones de §6 esto domina la carga de escritura (≈225 confirmaciones/s a 5.000 empresas frente a ~7/s de escrituras de negocio).
- **Todo corre en un solo hilo:** cualquier reporte, respaldo o consulta lenta detiene a todas las empresas.

Estos tres primeros se resuelven **sin cambiar de arquitectura** y son prerrequisito de cualquier modelo (§9, Etapa 0).

## 3. Los tres modelos

**Distinción obligatoria:** *base lógica* (un archivo SQLite o una base dentro de una instancia PostgreSQL) frente a *instancia independiente* (otro servidor o proceso de base de datos). Una base por empresa **no** implica un servidor por empresa.

```
MODELO A — Base compartida                    MODELO B — Una base por empresa             MODELO C — Híbrido (recomendado)
┌──────────────────────────┐                  ┌───────────────────────────┐               ┌──────────────┐  registro/resolución
│ App ──▶ [ BD única ]     │                  │ App ──▶ [e1][e2]…[eN]     │               │ Control (BD) │◀─ de empresas, usuarios,
│   company_id en cada fila│                  │   un archivo/BD por       │               │ tenants→shard│   suscripciones, auditoría
└──────────────────────────┘                  │   empresa (mismo servidor)│               └──────┬───────┘
 A1 SQLite compartida (hoy)                   └───────────────────────────┘                      │
 A2 PostgreSQL compartida + RLS                B1 archivos SQLite por empresa                ┌────┴─────────────┬──────────────────┐
                                               B2 bases lógicas PG en una instancia          ▼                  ▼                  ▼
                                               B3 instancia por empresa (excepcional)   Shard 1 (VPS)     Shard 2 (VPS)     Servidor dedicado
                                                                                         [e1..e800]        [e801..e1600]     [empresa grande]
```

### 3.1 Comparación (los 16 puntos pedidos)

Valoración: ✔ favorable · ◐ intermedio · ✖ desfavorable. «PG» = PostgreSQL. Las columnas B1/B2 separan el motor.

| # | Criterio | A1 SQLite compartida (hoy) | A2 PG compartida + RLS | B1 SQLite por empresa | B2 PG: una BD lógica por empresa | C Híbrido (control + shards de B1; B2/A2 posibles) |
|---|---|---|---|---|---|---|
| 1 | Seguridad y aislamiento | ◐ solo por `WHERE`; un olvido filtra (MT-7) | ✔ RLS añade una capa en el motor; sigue habiendo errores de resolución de empresa | ✔ un error de SQL **no puede** cruzar empresas; no elimina IDOR/permisos | ✔ igual y con roles por BD | ✔ igual que B + reparto físico |
| 2 | Complejidad de implementación | ✔ ya existe | ◐ migrar motor, adaptar SQL y tipos | ◐ contexto por solicitud, registro, orquestación | ✖ pooler por BD, catálogos, roles | ✖ la suma de B1 + enrutamiento entre servidores |
| 3 | Número de conexiones | ✔ 1 | ◐ pooler (PgBouncer) | ◐ manijas abiertas con LRU (tope por memoria y descriptores) | ✖ un pool por BD; cientos de BD activas fragmentan el pooler | ◐ por shard |
| 4 | Memoria y CPU | ✖ un hilo y una caché para todos | ✔ procesos múltiples, caché compartida | ◐ caché por manija abierta (hoy 20 MB cada una: hay que reducirla); CPU repartible por proceso | ◐ más memoria por BD activa | ✔ CPU y memoria escalan por shard |
| 5 | Tamaño de las bases | ✖ crece sin límite (28 copias completas en respaldos) | ◐ grande, con particiones | ✔ pequeñas (MB a pocos GB) | ✔ pequeñas | ✔ |
| 6 | Administración de migraciones | ✔ una sola | ✔ una sola | ✖ ×N: orquestador, canarios, reversión por empresa | ✖ ×N | ✖ ×N pero por lotes y por shard |
| 7 | Mantenimiento de esquemas | ✔ un esquema | ✔ | ✖ deriva de versiones entre empresas (hay que gestionarla) | ✖ igual | ✖ igual, mitigable con versionado |
| 8 | Respaldos | ✖ todo-o-nada; copias completas enormes | ✔ PITR nativo (WAL) | ◐ N archivos; réplica continua por archivo (Litestream o equivalente) o instantáneas por directorio | ◐ `pg_dump` por BD o WAL global | ◐ por shard |
| 9 | **Restauración individual** | ✖ hoy imposible (BD-9) | ◐ extracción con remapeo de ids | ✔ restaurar un archivo (minutos) | ✔ restaurar una BD | ✔ |
| 10 | Costos de infraestructura | ✔ el más bajo hoy; ✖ al crecer (servidor cada vez mayor) | ◐ servicio administrado o servidor propio | ✔ servidores pequeños (VPS comunes) y disco | ◐ más memoria por BD | ◐ más piezas operativas; menor costo por empresa a escala |
| 11 | Capacidad de crecimiento | ✖ techo de un servidor y un escritor | ✔ vertical grande + réplicas de lectura | ✔ horizontal por shard | ◐ limitada por catálogo/pooler (miles de BD en una instancia son costosas) | ✔ |
| 12 | Credenciales | ✔ una | ✔ pocas | ✔ ninguna por empresa (archivos); permisos del sistema | ✖ roles/credenciales por BD | ◐ por shard |
| 13 | Concentración de recursos | ✖ «vecino ruidoso»: una empresa grande frena a todas | ◐ gobernable (límites, réplicas) | ✔ aislada por archivo/proceso | ◐ | ✔ empresa grande a servidor propio |
| 14 | Rendimiento grandes/pequeñas | ✖ las grandes degradan a las pequeñas | ◐ | ✔ las pequeñas no sufren; las grandes se reubican | ✔ | ✔ |
| 15 | Recuperación ante fallas | ✖ un fallo afecta a todos | ✔ réplica en caliente / conmutación | ◐ el fallo afecta a un shard; réplica continua por archivo | ◐ réplicas por instancia | ✔ blast radius = un shard |
| 16 | Distribución entre varios VPS/servicios | ✖ no distribuible | ◐ réplicas de lectura y particiones | ✔ por tenant→shard | ◐ por instancia | ✔ por diseño |

**Lectura honesta de la tabla:** A1 gana en simplicidad, pierde en todo lo demás al crecer. A2 es una opción seria y madura si el equipo prefiere un motor de servidor (RLS, PITR, réplicas): su desventaja es que **no mejora por sí misma** la recuperación individual ni el aislamiento de recursos, y exige una migración de motor completa (tipos, SQL, transacciones). B2 con miles de bases lógicas en una sola instancia es el modelo menos adecuado de los cinco (catálogos, memoria por BD y fragmentación del pooler); B1 no tiene ese problema porque una «base lógica» SQLite es un archivo. C es B1 más un plano de control, para poder repartir.

### 3.2 Seguridad: qué mejora y qué no
- **Mejora:** un `WHERE` olvidado ya no filtra datos de otra empresa (la clase de defecto vigilada hoy por MT-7); una empresa comprometida no expone a las demás; la eliminación o restauración de una empresa afecta a un archivo.
- **No cambia:** IDOR dentro de la misma empresa, permisos por rol, robo de sesión, secretos del servidor; **aparece un riesgo nuevo y crítico: elegir la base equivocada** (error de resolución de empresa). Se mitiga fijando la conexión al inicio de la solicitud a partir de la sesión, sin parámetros del cliente, con pruebas de contexto (§7) y verificando en cada base una fila `tenant_id` propia que debe coincidir con la esperada.

## 4. Propuesta de arquitectura (Modelo C por etapas)

```
              Internet ─ HTTPS ─▶ Proxy/Traefik ─▶ Capa de aplicación (N procesos/servidores, sin estado de datos)
                                                          │ 1. sesión → usuario → empresa  (BD de control)
                                                          │ 2. empresa → shard/ruta de archivo (registro, con caché TTL)
                                                          ▼
                       ┌────────────── BD de control (SQLite o PG pequeña; réplica continua + respaldo) ──────────────┐
                       │ tenants(id, rnc_norm UNIQUE, shard_id, db_ref, estado, schema_version, plan, created_at)     │
                       │ users/sessions/mfa, plans, subscriptions, platform_payments, support, audit_platform, reviews│
                       │ share_tokens(token → tenant_id), legal_acceptances (índice), migration_jobs, shard_registry  │
                       └──────────────────────────────────────────────────────────────────────────────────────────────┘
                                   │ enruta por tenant_id (stickiness: toda empresa vive en un solo shard a la vez)
          ┌────────────────────────┼─────────────────────────┐
          ▼                        ▼                         ▼
  Shard A (VPS)             Shard B (VPS)             Dedicado (VPS grande)
  /data/tenants/e0001.db    /data/tenants/e0801.db    /data/tenants/e0123.db
  … hasta ~800–1.000        …                         (una sola empresa grande)
  réplica continua por archivo → almacenamiento de objetos (copias 2 y 3 del plan de respaldos)
```

**Base central de administración (plano de control):** contiene lo que hoy es global y lo que debe resolverse **antes** de conocer la empresa:
- `tenants`: identificador, RNC normalizado **único** (cierra MT-2 en el registro), shard, referencia de la base, estado (`provisioning`, `active`, `read_only`, `moving`, `closing`), versión de esquema, plan.
- Identidad: usuarios, sesiones, MFA, invitaciones y reinicios de contraseña (hoy el correo es único global; así se mantiene el inicio de sesión sin saber la empresa).
- Plataforma: planes, suscripciones, pagos de plataforma, soporte, reseñas, auditoría de plataforma.
- Índices de resolución pública: `token_de_enlace → empresa` (o prefijo de empresa dentro del token) y `RNC → empresa` (receptor e-CF); sin ellos las rutas públicas no sabrían qué archivo abrir.
- Resúmenes para reportes de plataforma (uso, facturación del mes, última actividad) **actualizados por eventos o por un trabajo nocturno**, para no consultar miles de archivos en cada pantalla del panel.

**Base de cada empresa (plano de datos):** el esquema actual de empresa (clientes, ítems, documentos, pagos, inventario, contabilidad…) en un archivo, con `PRAGMA user_version`, una fila `tenant_meta(tenant_id, schema_version)` y las tablas que hoy tienen `company_id` conservando esa columna (compatibilidad del código y de las pruebas; el filtro pasa a ser redundante pero inocuo).

**Registro y resolución de empresas:**
1. La solicitud llega con el token; `requireAuth` resuelve usuario y empresa **solo** desde el control (hoy `auth.js:362-371`).
2. Se consulta el registro (caché en memoria con TTL corto e invalidación al mover empresas) para obtener shard y ruta; si el shard no es el local, el proxy/aplicación **redirige internamente** a ese shard (cabecera interna firmada, no controlable por el cliente).
3. Se abre (o reutiliza de un conjunto LRU) la manija SQLite y se asocia a la solicitud mediante contexto asíncrono; los ayudantes `get/all/run/insert/tx` leen la manija del contexto. Sin contexto, los ayudantes **fallan** (nunca caen a una base por defecto).
4. Los trabajos programados recorren empresas por shard y establecen el contexto de cada una.

**Aprovisionamiento de una empresa nueva:** (a) fila `tenants` en estado `provisioning`; (b) copia de una plantilla de base ya migrada a la última versión (más rápido que ejecutar todas las migraciones); (c) sembrado por empresa (hoy `seedCompany`/`ensureDefaults`); (d) verificación (`integrity_check`, `tenant_meta`); (e) estado `active`. El proceso es idempotente y reintentable; una falla deja la empresa en `provisioning` y se limpia con un trabajo de recuperación, nunca con una empresa a medias visible al usuario.

**Mover una empresa entre servidores (sin pérdida y con interrupción mínima):**
1. Marcar `moving` y poner la empresa en **solo lectura** (las escrituras reciben un mensaje claro de mantenimiento breve).
2. Instantánea consistente con la API de respaldo de SQLite (o, si ya hay réplica continua, sincronización final de la réplica: ventana de segundos).
3. Copiar al destino (almacenamiento de objetos o transferencia directa), con suma de verificación SHA-256.
4. En destino: `integrity_check`, `tenant_meta`, conciliación (`reconcile.js`) y conteos de tablas contra el origen.
5. Cambiar `shard_id`/`db_ref` **en una sola transacción** del control y vaciar cachés de registro.
6. Estado `active`; el origen queda en solo lectura N días como reversión y luego se archiva (nunca se borra de inmediato).
Interrupción esperada: del orden de segundos a pocos minutos por empresa (depende del tamaño y de si hay réplica continua). Los identificadores **no se remapean** porque cada empresa tiene su archivo.

**Migrar de la base compartida actual a archivos por empresa (una vez):** extraer las filas de cada empresa **conservando sus identificadores** (son únicos globalmente hoy, así que no hay colisiones en un archivo propio) siguiendo el grafo de claves foráneas (la exportación `exportCompany` de `legal.js` ya recorre ese grafo), con las secuencias autoincrementales fijadas en el máximo; verificar con conciliación, conteos y sumas por tabla; empresa por empresa, empezando por las internas/de prueba y siguiendo con canarios. La base compartida permanece intacta y de solo lectura durante el periodo de verificación. Esto **no se ejecuta** en esta fase.

**Automatización de actualizaciones (migraciones por empresa):**
1. Migraciones numeradas e idempotentes con `PRAGMA user_version` (hoy no existe: BD-10).
2. Patrón **expandir y contraer**: la versión N de la aplicación debe funcionar con esquemas N−1 y N durante el despliegue.
3. Orden: respaldo previo (instantánea) → empresas canarias internas → 1 % de empresas → lotes con límite de concurrencia, con migración «perezosa» al primer uso y un migrador de fondo; cada empresa registra su estado y su error en `migration_jobs`.
4. **Reversión:** restaurar la instantánea previa de esa empresa (barata porque es un archivo); una migración que falla afecta a esa empresa, no a todas.
5. Panel con la distribución de versiones de esquema y las empresas pendientes.

## 5. Capacidad de conexiones, memoria y descriptores (B1/C)

- Cada manija SQLite abierta usa 3 descriptores (base, `-wal`, `-shm`) y una caché de páginas (**hoy `cache_size = -20000` ≈ 20 MB por conexión**): 500 manijas abiertas con esa configuración serían ≈ 10 GB. Con una caché de 1 a 4 MB por empresa y un conjunto LRU de unas cientos de manijas (el resto se abre bajo demanda en milisegundos) el consumo es del orden de 0,5 a 2 GB por proceso. **Estos valores son estimaciones a validar**.
- El límite de descriptores del proceso/contendor debe subirse (la unidad `systemd` del repositorio ya fija `LimitNOFILE=65536`).
- Un proceso Node sigue siendo un hilo: el aislamiento de escritores por archivo elimina la contención de bloqueo de escritura entre empresas, pero **el procesamiento sigue siendo secuencial por proceso**; para usar varios núcleos se ejecutan **varios procesos por servidor**, cada uno con un conjunto de empresas (enrutamiento por empresa), o hilos de trabajo para reportes.

## 6. Escenarios de capacidad y costo

**Supuestos (todos son estimaciones a validar con datos reales; no son mediciones):** A1: 40 % de las empresas registradas están activas en el día. A2: en la hora pico, el 25 % de las activas están conectadas, con 1,5 usuarios cada una (usuarios concurrentes ≈ 0,15 × empresas registradas). A3: cada usuario genera una petición cada ~3,3 s (≈ 6 llamadas por pantalla cada ~20 s, 0,3 peticiones/s). A4: 20 facturas por día y empresa activa (concentradas ×3 en el pico), con un pago por factura. A5: 3 % de las peticiones son reportes. A6: tamaño de datos por empresa 20 a 200 MB al año (muy sensible a las imágenes). **Medición de referencia (desarrollo):** ≈ 140 KB de datos iniciales por empresa de demostración y ≈ 0,7 KB por factura de una línea (≈ 2–3 KB una típica de varias líneas, con su asiento y movimientos), de modo que 20 facturas diarias son del orden de 5–20 MB al año **sin imágenes**; el rango alto del supuesto lo explican las imágenes y los adjuntos. A7: un proceso Node en un vCPU de VPS atiende de 100 a 400 peticiones por segundo mixtas (las mediciones de desarrollo dan 500 a 2.000/s sin red, y se aplica un factor de 3 a 5× por VPS más HTTP/TLS; **sin medir en el VPS**). A8: precios mensuales de mercado aproximados, a confirmar con cada proveedor.

| Empresas registradas | Activas/día | Usuarios concurrentes (pico) | Peticiones/s (pico) | Escrituras de negocio/s (pico) | Confirmaciones/s hoy (incluye sesión por petición) |
|---|---|---|---|---|---|
| 100 | 40 | 15 | ~5 | ~0,1 | ~5 |
| 500 | 200 | 75 | ~22 | ~0,5 | ~22 |
| 1.000 | 400 | 150 | ~45 | ~1,1 | ~46 |
| 2.000 | 800 | 300 | ~90 | ~2,2 | ~92 |
| 5.000 | 2.000 | 750 | ~225 | ~5,5 | ~230 |

**Lectura:** con los defectos de §2 corregidos, la carga de peticiones de los escenarios cabe en pocos núcleos; **la escritura de sesión por petición multiplica por ~40 las confirmaciones a disco** frente a las escrituras de negocio y es lo primero que saturaría un VPS con disco virtualizado. Hasta 500 empresas la arquitectura actual con las correcciones de la Etapa 0 es suficiente según estas estimaciones; entre 1.000 y 2.000 empiezan a pesar el escritor único, los reportes y el vecino ruidoso; a 5.000 el modelo compartido de un solo proceso no es sostenible.

| Escenario | A1 SQLite compartida (con Etapa 0) | A2 PostgreSQL compartida | C híbrido (B1 por shards) |
|---|---|---|---|
| **100** | 1 VPS 2 vCPU/4 GB · USD 12–25 | innecesario | innecesario (preparar la capa de contexto) |
| **500** | 1 VPS 4 vCPU/8 GB · USD 25–50 | USD 60–150 (servicio pequeño) | 1 VPS; empezar archivos por empresa · USD 25–60 |
| **1.000** | límite: 4 vCPU/8 GB con riesgo por escritor único · USD 40–80 | 4 vCPU/16 GB + réplica · USD 150–400 | 2 shards + control · USD 70–150 |
| **2.000** | no recomendado | 8 vCPU/32 GB + réplica · USD 300–800 | 3 shards + control + 1 en espera · USD 130–300 |
| **5.000** | no viable | 16 vCPU/64 GB + réplicas · USD 600–1.800 | 6 shards + control + 2 en espera + dedicados · USD 300–700 |
| Almacenamiento de objetos (respaldos, 3 copias) | 50 MB × N × 3 | igual | igual (réplica continua por archivo) |

- A 5.000 empresas con 50 MB al año por empresa, los datos son del orden de 250 GB por año; con retención de copias completas como hoy (28 copias) serían ~7 TB: **la política de copias completas diarias no escala** y debe sustituirse por réplica continua (ver el informe de respaldos).
- Los costos excluyen personal, monitoreo comercial, egreso de datos y desarrollo de las herramientas nuevas; el costo de desarrollo (contexto por empresa, registro, orquestador de migraciones, herramienta de movimiento) es el mayor y **no** está incluido.

## 7. Riesgos de la recomendación y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Abrir la base de otra empresa por un error de resolución | Contexto fijado al inicio de la solicitud desde la sesión; prueba automática que, para cada ruta, verifica que `tenant_meta.tenant_id` de la manija coincide con la sesión; los ayudantes fallan sin contexto; las pruebas `tenant-adversarial`/`tenant-sweep` se ejecutan sobre el modo de archivos por empresa |
| Reportes de plataforma entre miles de archivos | Resúmenes en el plano de control por eventos o trabajo nocturno; consultas ad hoc con límite de concurrencia |
| Deriva de versiones de esquema | `user_version`, `migration_jobs`, tablero de versiones, compatibilidad N−1/N |
| Miles de archivos que respaldar | Réplica continua por archivo + instantánea por lotes; ensayo de restauración por empresa (BD-9 desaparece) |
| Descriptores y memoria | Conjunto LRU, caché reducida por manija, límites del contenedor, métricas de manijas abiertas |
| Empresas sin actividad con manijas abiertas | Cierre por inactividad |
| Trabajos programados que dejan de ver empresas | El planificador itera el registro por shard; prueba de que todas las empresas activas fueron visitadas |
| Rutas públicas (enlaces, receptor e-CF) | Índices globales en el plano de control |
| Complejidad operativa | Etapas con puertas de decisión (§9); automatizar antes de multiplicar piezas |

## 8. Cuándo preferir PostgreSQL (criterios de decisión)

La ruta SQLite por empresa **no excluye** PostgreSQL; conviene evaluarlo si ocurre cualquiera de estas condiciones: (1) se exige conmutación automática con RPO ≈ 0 y RTO de minutos; (2) más de ~10–20 servidores de datos; (3) se necesitan consultas analíticas entre empresas frecuentes; (4) varios procesos deben escribir en una misma empresa grande; (5) el equipo operativo ya domina PostgreSQL y prefiere un servicio administrado. En ese caso, el diseño más prudente es **A2/C2**: PostgreSQL compartido con RLS y particionamiento para el grueso de empresas pequeñas, y una base lógica dedicada para empresas grandes, usando el mismo plano de control. La capa de contexto por empresa (Etapa 1) sirve a ambas rutas.

## 9. Plan de escalamiento gradual (con puertas de decisión)

| Etapa | Empresas | Qué se hace | Datos que se mueven | Puerta para pasar a la siguiente |
|---|---|---|---|---|
| **0 — Cimientos** | hasta ~100 | Índices de `items`/`contacts` e inventario con `company_id`; renovar la sesión solo cada N minutos; respaldos externos funcionando con ensayo mensual (informe de respaldos); paginación de listados y reportes; migraciones versionadas | Ninguno (solo índices y código) | Medición en el VPS con pruebas de carga (informe de rendimiento): p95 y utilización bajo el escenario de 500 |
| **1 — Capa de contexto** | ~100–500 | Registro de empresas y resolución en el plano de control **dentro de la misma base**; conexión por solicitud mediante contexto asíncrono, todavía apuntando a la base única; unicidad del RNC; índices globales de enlaces/e-CF; pruebas de contexto | Ninguno (se activa por bandera y se prueba en paralelo) | Todas las pruebas de aislamiento verdes con la capa activa; sin diferencias en conciliación |
| **2 — Archivos por empresa en un servidor** | ~500–1.000 | Aprovisionamiento de plantilla; migración **empresa por empresa** con verificación; migrador de esquemas por empresa; respaldos por archivo; reducir la caché por manija | Copia de cada empresa a su archivo, con la base compartida intacta y de solo lectura | Restauración individual ensayada; migración masiva de esquema ensayada con reversión; métricas de memoria/descriptores estables |
| **3 — Varios servidores (shards)** | ~1.000–5.000 | Enrutamiento por empresa entre servidores; herramienta de movimiento de empresas; servidor dedicado para empresas grandes; réplica continua por archivo; monitoreo por shard | Mover empresas entre shards con el procedimiento de §4 | Simulacro de pérdida de un shard con RTO medido; reparto equilibrado |
| **4 — Evaluación de PostgreSQL** | según §8 | Decisión basada en medición y en los criterios | Solo si se decide | Decisión del propietario |

**Garantías de seguridad de los datos en cada paso:** respaldo verificado y restaurado en aislamiento antes de cada migración de datos; cada empresa se mueve por separado y puede revertirse; la fuente permanece intacta y de solo lectura durante el periodo de verificación; verificación con `reconcile.js` y conteos por tabla; ninguna eliminación hasta cerrar el periodo de verificación; todo con aprobación explícita del propietario.

## 10. Qué no se verificó

- **El VPS y producción:** no tuve acceso; los recursos (1 vCPU, 3,8 GB, 48 GB) vienen de la documentación del 19/10/2026. No se midieron IOPS, latencia de sincronización a disco, ancho de banda ni consumo real de los contenedores.
- **Mediciones:** hechas en una máquina de desarrollo con una base pequeña sintética; los factores de 3 a 5× y las capacidades por vCPU son supuestos.
- **Modelos A2/B2:** no se probó PostgreSQL; la comparación se basa en el conocimiento general de su comportamiento y no en pruebas con CUÁDRATE.
- **Costos:** rangos de mercado aproximados, sin cotizaciones; excluyen desarrollo y personal.
- **Réplica continua por archivo con miles de bases:** no se probó con CUÁDRATE; su viabilidad y consumo con 1.000 o más archivos por servidor debe validarse en un entorno aislado antes de la Etapa 2.
- **Cambio de código necesario:** se estimó por conteo de usos de la conexión, no por una prueba de concepto.

## 11. Pendiente de tu autorización

Esta fase es solo diseño. Lo que no requiere decisión arquitectónica y conviene primero es la **Etapa 0** (índices, sesión, respaldos, paginación): beneficia a cualquier modelo. Las Etapas 1 a 3 requieren tu aprobación específica (cambios de esquema, un plano de control nuevo, migración de datos empresa por empresa y costo de infraestructura); si las autorizas, preparo cada una como instrucción técnica para Codex con criterios de aceptación y una prueba de concepto aislada **antes** de tocar datos reales.
