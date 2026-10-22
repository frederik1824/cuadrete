# Auditoría general de CUÁDRATE.cloud

Fecha: 2026-10-21 · Rama revisada: `feature/cuadrate-simple-advanced` (commit `8a6b84f`) · Fase: **solo diagnóstico**. No se modificó código, producción, datos ni migraciones.

## 0. Alcance, método y límites

**Qué se hizo:** lectura estática del código del servidor (`server/src`, ~11.800 líneas) y de la configuración de despliegue (`Dockerfile`, `deploy/`, `docs/`), `npm audit`/`npm outdated` (solo lectura) y consultas de solo lectura sobre una **copia de la base de desarrollo** (no producción, no la base real).

**Qué NO se hizo / no pudo verificarse** (por tanto no se declara seguro):
- No se accedió al VPS ni a producción. Los datos del VPS (1 vCPU, 3,8 GB RAM, 48 GB de disco, Ubuntu 24.04, Dokploy + Traefik) vienen de `docs/DESPLIEGUE_DOKPLOY.md` (medición del 19/10/2026), no de una medición propia hoy.
- No se ejecutó la suite de pruebas del servidor en esta auditoría; la cobertura se infiere por los nombres de archivos de `server/test/`.
- No se hizo revisión línea por línea de las ~35 rutas: el aislamiento entre empresas se revisó con un barrido heurístico y lectura de las rutas sensibles. **No hay prueba formal de que no exista una fuga entre empresas.**
- No se revisó el cliente React en profundidad (solo almacenamiento de sesión y dependencias), ni el catálogo de adaptadores de pago (`payments/providers.js`), ni los textos legales.
- No se probaron cargas, concurrencia real, restauración de respaldos ni tiempos de recuperación.

## 1. Inventario técnico

| Aspecto | Hallazgo |
|---|---|
| Backend | Node.js (imagen `node:24`; local v26) con Express 5.3, ESM, sin framework ORM |
| Base de datos | **SQLite embebido (`node:sqlite`) en un único archivo compartido por todas las empresas**, modo WAL, `foreign_keys=ON` (`server/src/db.js:9-14`) |
| Frontend | React 18.3 + Vite + TypeScript; el servidor Express sirve el build estático |
| Dependencias servidor | express, cors, compression, nodemailer, pdfkit, sharp, node-forge, xml-crypto, @xmldom/xmldom, xpath, qrcode (11, todas fijadas a versión exacta) |
| Despliegue | Dockerfile multi-etapa (usuario no-root, `HEALTHCHECK`, volumen `/data`); Dokploy + Traefik en VPS; alternativas `deploy/Caddyfile`, `nginx.conf`, `devs-erp.service` (systemd endurecido) |
| Servicios externos | DGII (e-CF: semilla, recepción, estado) en `routes/ecf.js:391-431`; SMTP (nodemailer); `rclone` opcional para respaldo externo; heartbeat HTTP opcional (`alerts.js:58`) |
| Tareas programadas | Dentro del mismo proceso: respaldos, alertas, ciclo de uso, avisos de suscripción, purga, recurrentes, recordatorios (`index.js:174-215`) |
| Tamaño del esquema | 82 tablas, 73 índices (copia de desarrollo) |
| Pruebas | ~60 archivos en `server/test/` (aislamiento, seguridad, respaldos, POS, e-CF, etc.) |

## 2. Resumen ejecutivo

| Severidad | Cantidad |
|---|---:|
| Crítico | 1 |
| Alto | 5 |
| Medio | 8 |
| Bajo | 6 |

**Conclusión:** la base de seguridad aplicativa es razonablemente cuidada (sesiones con hash, 2FA para superadmin, secretos cifrados con AES-GCM, validación de configuración de producción, límites de tasa, cabeceras). Los riesgos principales no son de "código descuidado" sino **estructurales para crecer a 1.000–5.000 empresas**: un solo archivo SQLite sin réplica, RPO de 24 h, un único proceso que bloquea el bucle de eventos en cada consulta, dinero en `REAL`, y ausencia de unicidad a nivel de base en la numeración fiscal.

---

## 3. Hallazgos

### CRÍTICO

#### C-1 · Una sola base SQLite en un único VPS, con respaldo diario y sin réplica: pérdida de hasta 24 h de datos contables de TODAS las empresas
- **Evidencia:** `db.js:9` (un archivo); `backup.js:183-199` (`startBackupScheduler` crea un respaldo si el último tiene ≥ 24 h, `dayMs`); respaldo externo solo si existe `BACKUP_RCLONE_REMOTE` (`backup.js:81`) y está documentado como opcional; el despliegue es un único contenedor (`Dockerfile`, `docs/DESPLIEGUE_DOKPLOY.md`). Retención 14 diarios / 8 semanales / 6 mensuales (`backup.js:~140-175`).
- **Causa:** arquitectura de un solo nodo y respaldo "snapshot diario" (`VACUUM INTO`) sin copia continua del WAL.
- **Consecuencia:** un fallo de disco, borrado accidental del volumen, corrupción o compromiso del VPS pierde hasta ~24 h de facturas, pagos y asientos de **todos** los clientes, con obligaciones fiscales (NCF/e-CF) ya emitidas. Restaurar es todo-o-nada: no existe restauración por empresa (la base es compartida).
- **Probabilidad:** baja por evento, pero impacto catastrófico y creciente con cada cliente. El respaldo externo cifrado **no está verificado como activo** en producción (depende de variables que no pude ver).
- **Solución recomendada:** (1) exigir respaldo externo cifrado como requisito de arranque en producción (`assertProductionConfiguration`); (2) replicación continua del WAL (p. ej. Litestream a almacenamiento externo) para RPO de segundos; (3) simulacro de restauración documentado y periódico; (4) definir RPO/RTO objetivo; (5) a mediano plazo evaluar PostgreSQL gestionado.
- **Riesgo de aplicar:** bajo para (1)-(3) (aditivos); (5) es una migración mayor con riesgo alto y debe planificarse aparte.

### ALTO

#### A-1 · Todo el acceso a datos es síncrono y de un solo hilo: un único proceso atiende a todas las empresas
- **Evidencia:** `node:sqlite` `DatabaseSync` (`db.js:1,9`); helpers `all/get/run` síncronos (`db.js:353-355`); `tx()` usa un contador global `txDepth` (`db.js:337-351`). Informe propio de rendimiento: con 60.000 facturas, `/reports/dgii-607` tarda 0,39 s y devuelve 10,6 MB (`docs/RENDIMIENTO_RESULTADOS.md`); receivables/payables/DGII siguen en memoria completa (P6 no implementado).
- **Causa:** cada consulta bloquea el bucle de eventos; con 1 vCPU, un reporte pesado detiene a todos los demás clientes.
- **Consecuencia:** latencia en cola y timeouts cuando varias empresas piden reportes/cierres a la vez; a 2.000–5.000 empresas se vuelve el cuello de botella principal. Además `tx()` es incorrecto si alguien introduce `await` dentro (hoy no hay `tx(async…)`: verificado por grep, pero no hay protección).
- **Probabilidad:** alta al crecer; ya medible con una empresa grande.
- **Solución:** paginar/stream de reportes (P6); mover reportes y exportaciones a un worker (`worker_threads`) con conexión de solo lectura; añadir límite de tiempo por consulta; prueba de carga con N empresas concurrentes; medir p95 antes de cada hito de 1.000 empresas. Proteger `tx()` contra funciones async.
- **Riesgo de aplicar:** medio (cambia contratos de reportes si se pagina; usar compatibilidad hacia atrás).

#### A-2 · Dinero almacenado como `REAL` (punto flotante)
- **Evidencia:** `sales_docs.total/subtotal/paid`, `sales_doc_lines.*`, `payments.amount`, `bank_transactions.amount`, `purchase_docs.total`, etc. son `REAL` (consulta del esquema). Redondeo en aplicación con `round2` (`lib.js:13`).
- **Causa:** tipos numéricos binarios para valores monetarios.
- **Consecuencia:** acumulación de errores de centavos en sumas grandes, descuadres entre `paid` y pagos, o entre mayor y auxiliares; difíciles de detectar. Existen pruebas de balance (`css-balance.test.js`), pero no se verificó que cubran sumas masivas.
- **Probabilidad:** media; crece con volumen y reportes agregados.
- **Solución:** a mediano plazo migrar a enteros en centavos; mientras tanto, un job de conciliación que compare `SUM(líneas)` vs encabezado, `paid` vs asignaciones y debe vs haber por empresa, con alerta.
- **Riesgo de aplicar:** alto para la migración de tipos (toca casi todo el sistema); bajo para el job de conciliación (solo lectura).

#### A-3 · La numeración fiscal (NCF) no tiene restricción de unicidad en la base de datos
- **Evidencia:** `sales_docs.number` sin índice único (solo `idx_sales_share` es único; esquema de `sales_docs`); `takeNumber` hace SELECT y luego UPDATE `next_number+1` (`lib.js:61-69`); `number_templates` se incrementa fuera de cualquier restricción.
- **Causa:** la exclusión depende de que todo corra en un solo proceso síncrono dentro de `tx()`.
- **Consecuencia:** dos instancias del servidor, un script, una importación o una edición manual de la tabla pueden duplicar un NCF/número de factura sin que la base lo impida; una factura con NCF duplicado es un problema fiscal grave.
- **Probabilidad:** hoy baja (un proceso); sube al escalar a más de una instancia o con importaciones.
- **Solución:** `CREATE UNIQUE INDEX … ON sales_docs(company_id, doc_type, number) WHERE number IS NOT NULL` (precedido de una consulta de duplicados existentes en la base real, solo lectura); incrementar `next_number` con `UPDATE … RETURNING` atómico.
- **Riesgo de aplicar:** medio: si ya hay duplicados históricos, el índice falla; hay que limpiarlos antes (decisión contable).

#### A-4 · Tokens de verificación y recuperación de contraseña escritos en el log cuando no hay SMTP
- **Evidencia:** `mailer.js:40-42`: si no hay `host`/`from`, `console.info('[correo de plataforma]', JSON.stringify(message))` imprime el mensaje completo, que incluye enlaces con token de verificación/recuperación/invitación (`routes/auth.js:88-92`); `deploy/devs-erp.service` y `logrotate` conservan logs 14 días; `dokploy.env.example` indica que "sin SMTP, los correos solo se escriben en el log". Observado en esta sesión: el log de desarrollo mostró cuerpos de correo completos.
- **Causa:** modo "sin correo" pensado para desarrollo, no bloqueado en producción.
- **Consecuencia:** cualquiera con acceso a logs (o a un sistema de recolección de logs) puede tomar el control de cuentas (reset de contraseña) o validar correos ajenos.
- **Probabilidad:** media si producción arranca sin SMTP configurado (no verificado si lo está).
- **Solución:** en producción, exigir SMTP en `assertProductionConfiguration` o no imprimir cuerpo/enlaces (solo destinatario y asunto); redactar tokens en logs.
- **Riesgo de aplicar:** bajo; sin SMTP los usuarios no recibirían correos (hoy tampoco, salvo leyendo el log).

#### A-5 · Dependencias con vulnerabilidades altas conocidas
- **Evidencia:** `npm audit --omit=dev`: `node-forge` (GHSA-86w9-cpqp-85rv, **sin parche disponible**) y `compression` < 1.8.2 (GHSA-vc2v-76pw-4v95, DoS por fuga de memoria; la versión fijada es 1.8.1, la 1.8.2 existe). `node-forge` se usa para el certificado `.p12` y firma e-CF (`routes/ecf.js:205`).
- **Causa:** dependencia sin mantenimiento activo y versión fijada una por debajo del parche.
- **Consecuencia:** `compression`: un cliente puede agotar memoria del único proceso (afecta a todas las empresas). `node-forge`: la verificación de firmas RSA PKCS#1 v1.5 es laxa; el riesgo real depende de si se usa para verificar firmas de terceros (**no determinado** en esta revisión; el uso principal observado es leer el `.p12` y firmar).
- **Probabilidad:** `compression` media (se puede desactivar con `DISABLE_COMPRESSION=1` si el proxy ya comprime; no verificado cómo está en producción); `node-forge` baja a media.
- **Solución:** subir `compression` a 1.8.2 (cambio de patch) o desactivarla en favor de Traefik; planificar reemplazo de `node-forge` por `node:crypto`/`@peculiar/x509`.
- **Riesgo de aplicar:** bajo (compression); medio-alto (reemplazar forge: toca la firma fiscal, requiere pruebas contra DGII certificación).

### MEDIO

#### M-1 · Sin versionado de migraciones; el esquema muta al arrancar
- **Evidencia:** `addColumn` y `CREATE … IF NOT EXISTS` en `db.js` (p. ej. `db.js:461`, `647`); ningún uso de `PRAGMA user_version` ni tabla `schema_migrations` (grep sin resultados). `index.js:45-48` ejecuta `migrateSecrets` y `ensureDefaults`+`ensureLedger` para **todas** las empresas en cada arranque.
- **Consecuencia:** no hay registro de qué cambios se aplicaron, ni reversión, ni forma de probar una migración aislada; el arranque tarda O(empresas) y una falla a mitad de camino en producción deja el esquema en estado parcial. Con 5.000 empresas el reinicio se vuelve lento (y la app está fuera de servicio durante él).
- **Solución:** introducir tabla de versiones y migraciones numeradas e idempotentes; ejecutar `ensureDefaults/ensureLedger` solo al crear empresa o por migración única; respaldar automáticamente antes de migrar.
- **Riesgo:** medio; requiere congelar el esquema actual como línea base.

#### M-2 · Aislamiento entre empresas solo por convención en la aplicación (sin defensa en profundidad)
- **Evidencia:** 24 tablas sin `company_id` (hijas como `sales_doc_lines`, `journal_lines`, `payment_allocations`, `purchase_doc_lines`, `kit_components`, `price_list_items`, etc.); el filtrado depende de `AND company_id=?` en cada consulta con `req.cid` (`routes/auth.js:370`). El barrido heurístico encontró consultas por `id` sin `company_id` (p. ej. `routes/catalog.js:368,382,388`, `routes/money.js:390`, `routes/pos.js:337`), pero en los casos revisados el `id` provenía de un registro ya validado o recién insertado. Existen pruebas `tenant-isolation.test.js` y `tenant-sweep.test.js`.
- **Consecuencia:** un solo endpoint nuevo que olvide el filtro filtra datos de otra empresa; SQLite no ofrece RLS. A 1.000+ empresas el impacto de un olvido es regulatorio (datos fiscales de terceros).
- **Probabilidad:** baja hoy (hay pruebas), crece con cada endpoint nuevo.
- **Solución:** envolver el acceso en un helper que exija `company_id` (lint/regla de revisión), ampliar `tenant-sweep` para cubrir TODAS las rutas automáticamente (que recorra el router y pruebe con dos empresas), y revisar manualmente las 4 rutas señaladas. **No se verificó exhaustivamente: no declarar el aislamiento como probado.**
- **Riesgo:** bajo.

#### M-3 · Cada petición autenticada escribe en la base (sesión deslizante)
- **Evidencia:** `routes/auth.js:369` ejecuta `UPDATE sessions SET expires_at=?` en cada request, además de dos SELECT (`:361,367`).
- **Consecuencia:** amplifica escrituras sobre el único archivo y el bloqueo de WAL; relevante bajo carga (`API_LIMIT_PER_MINUTE=2400` por IP).
- **Solución:** renovar la expiración solo si pasaron > N minutos desde la última renovación.
- **Riesgo:** bajo.

#### M-4 · Límite de tasa en memoria y por IP; depende de `TRUST_PROXY` correcto
- **Evidencia:** `index.js:72-86` (Map en proceso; 2.400/min por IP, 60/min para POST `/auth/*`); `index.js:54` pone `trust proxy` en `false` si `TRUST_PROXY` no está definido; producción exige la variable (`secrets.js:71,75`) pero **no se verificó su valor en el VPS**. Con Traefik delante, un valor incorrecto haría que todos los usuarios compartan la IP del proxy (bloqueo masivo) o que un atacante falsifique `X-Forwarded-For` (evasión del límite).
- **Consecuencia:** además el contador se pierde al reiniciar y no escala a varias instancias. Las rutas públicas (`/api/public/ecf/:rnc`, enlaces compartidos `delivery.js:70`, reseñas) solo tienen el límite global.
- **Solución:** confirmar el número de saltos (1 con Traefik); límites específicos por ruta pública; a futuro, límite en Traefik/almacén compartido.
- **Riesgo:** bajo.

#### M-5 · Sesión (token de portador) guardada en `localStorage` del navegador
- **Evidencia:** `client/src/lib/api.ts:4-7`.
- **Consecuencia:** cualquier XSS roba la sesión completa. Mitigante: CSP restrictiva (`index.js:62`: `default-src 'self'`, sin `script-src` inseguro), pero `style-src 'unsafe-inline'`.
- **Solución:** cookie `HttpOnly; Secure; SameSite=Lax` con protección CSRF.
- **Riesgo:** medio (cambia el modelo de autenticación del cliente).

#### M-6 · Mezcla de ciclos de vida: respaldos, correos y tareas programadas viven en el proceso web
- **Evidencia:** `index.js:174-215`.
- **Consecuencia:** si se escala a 2 instancias, los respaldos, recordatorios y recurrentes se duplicarían (documentos recurrentes duplicados o correos repetidos). Con una sola instancia: un reinicio durante `VACUUM INTO`/envío deja trabajos a medias.
- **Solución:** bloqueo/lease por tarea en base, o proceso "worker" separado.
- **Riesgo:** medio.

#### M-7 · Llamadas a la DGII sin tiempo límite
- **Evidencia:** `routes/ecf.js:391-431` (`fetch` sin `AbortSignal.timeout`; el único con timeout es `alerts.js:58`).
- **Consecuencia:** una DGII lenta deja peticiones colgadas y acumula conexiones en un proceso único.
- **Solución:** timeouts y reintentos con retroceso; estado "pendiente" recuperable por un job.
- **Riesgo:** bajo.

#### M-8 · Sin pista de auditoría por empresa para operaciones financieras
- **Evidencia:** solo existe `platform_audit` (acciones de plataforma, `routes/auth.js:72`); `sales.js` no registra auditoría (`grep -c audit` = 0). Hay borrado físico de borradores y de asientos manuales (`sales.js:350-357`, `accounting.js:199-205`), con control de periodo cerrado en asientos.
- **Consecuencia:** ante una disputa no es posible reconstruir quién cambió o anuló qué y cuándo.
- **Solución:** tabla `audit_log(company_id, user_id, acción, entidad, antes/después, fecha, ip)` append-only para anulaciones, edición de precios, pagos, asientos y cambios de permisos.
- **Riesgo:** bajo (aditivo), con costo de almacenamiento.

### BAJO

- **B-1 · Archivo de respaldo con usuario real en el historial git.** `server/devs_erp.db.bak-20261014-1048` está **versionado** (`git ls-files`), contiene una cuenta demo con rol admin. El repositorio no tiene remoto hoy; si se publica, los datos quedan expuestos. Solución: purgar con `git filter-repo` (reescribe historial; requiere aprobación explícita) y rotar esa cuenta. Pendiente desde la auditoría anterior.
- **B-2 · `.gitignore` incompleto.** `server/database.sqlite` aparece sin seguimiento y no está ignorado (el `.gitignore` solo cubre `*.db`, `*.db-*`, `*.db.bak-*`); `.gitignore` ignora `deploy/.env.production.example` (el ejemplo, no un secreto real) y `.claude/`. Riesgo de subir una base por error. Solución: añadir `*.sqlite*`.
- **B-3 · CSP con `style-src 'unsafe-inline'`** (`index.js:62`) y sin `Strict-Transport-Security` si `req.secure` es falso detrás del proxy (depende de `TRUST_PROXY`); Traefik puede añadirlo. No verificado en el VPS.
- **B-4 · Desactualizaciones menores:** `@xmldom/xmldom` 0.8.15 (última 0.9.12), `nodemailer` 10.0.12 (10.1.7), `xml-crypto` 6.3.3 (6.4.0), `xpath` 0.0.33 (0.0.35); cliente: `react-router-dom` con 2 avisos moderados. `xml-crypto`/`xmldom` participan en la firma e-CF: actualizar con pruebas.
- **B-5 · Registro devuelve 409 "ya existe una cuenta"** (enumeración de correos), conocido y pospuesto.
- **B-6 · `PRAGMA busy_timeout` no configurado y `cache_size` de 20 MiB por conexión** (`db.js:14`): irrelevante con un solo proceso, pero causará errores `SQLITE_BUSY` si se agrega un worker/segundo proceso.

---

## 4. Lo que SÍ se observó bien (con su evidencia)

- Tokens de sesión almacenados como hash, expiración y cierre de otras sesiones al cambiar contraseña (`routes/auth.js:358-377,399-410`).
- Superadministrador identificado por correo de entorno y obligado a 2FA verificada (`auth.js:20-21,375`).
- Secretos por empresa (`.p12` y su clave, contraseña SMTP) cifrados con AES-256-GCM, con versión de clave y rotación (`secrets.js`); respaldos externos cifrados (`backup-offsite.js`).
- El servidor se niega a arrancar en producción sin variables críticas (`secrets.js:69-76`).
- Imágenes limitadas a 40 MP (`images.js:23,39`); JSON limitado a 200 KB (5 MB solo en rutas de carga) (`index.js:88-91`).
- Contenedor no-root, `HEALTHCHECK`, `.dockerignore` excluye bases de datos y secretos; `systemd` con `NoNewPrivileges`, `ProtectSystem=strict`.
- WAL con `synchronous` por defecto (FULL), documentado a propósito (`db.js:11-14`).
- Respaldos con verificación de integridad y retención que nunca borra el último respaldo íntegro (`backup.js:37-79,140-175`).
- Verificación de integridad de la copia de desarrollo: `integrity_check` = `ok`, `foreign_key_check` sin violaciones (**solo esa copia, no producción**).

## 5. Procesos con riesgo de inconsistencia financiera o pérdida de información

1. **Restauración todo-o-nada** de una base compartida (C-1): recuperar a una empresa implica revertir a todas.
2. **Numeración fiscal sin restricción a nivel de base** (A-3) y consumo de número fuera de una transacción propia (`takeNumber`).
3. **Dinero en REAL** y `paid` mantenido como columna desnormalizada de pagos + notas de crédito (A-2).
4. **Borrado físico** de borradores y asientos manuales, y `AUTO_PURGE` de empresas cerradas a los 90 días (`legal.js:281`): irreversible; depende de que el respaldo externo exista (C-1).
5. **Migración al arrancar** sin versionado (M-1).
6. **Reintentos de e-CF sin timeout/estado recuperable** (M-7): un corte puede dejar un documento firmado pero no enviado.
7. **Recurrentes cada hora y recordatorios** dentro del proceso web (M-6).

## 6. Recursos del VPS: qué se puede verificar y qué requiere medición

| Recurso | Dato disponible | Qué falta medir (solo lectura) |
|---|---|---|
| CPU | 1 vCPU (documento del 19/10) | carga promedio, `iowait`, uso durante reportes pesados |
| RAM | 3,8 GB | RSS del contenedor Node (el `MemoryMax=1G` de `devs-erp.service` no aplica bajo Dokploy), memoria de Dokploy/Traefik/otros servicios, uso de swap |
| Disco | 48 GB | crecimiento de la base y de `/data/backups` (cada respaldo es una copia completa), espacio libre mínimo para `VACUUM INTO` (necesita ≈ tamaño de la base libre) |
| Red | — | ancho de banda, latencia a la DGII, límites del proveedor |
| Copias | — | si `BACKUP_RCLONE_REMOTE` y `BACKUP_ENCRYPTION_KEY` están definidos y si el último respaldo externo existe y descifra |
| Config | — | valor real de `TRUST_PROXY`, `DISABLE_COMPRESSION`, SMTP, `AUTO_PURGE`, `LEGAL_ENFORCE_FINAL` |
| Seguridad host | — | firewall (solo 80/443; el panel de Dokploy responde también en `:3000`), actualizaciones del SO, acceso SSH, logs retenidos |

**Capacidad:** con 1 vCPU y un solo proceso síncrono, no hay evidencia para afirmar que soporte 1.000 empresas activas; no existe prueba de carga multiempresa. La única medición disponible (60.000 facturas de una sola empresa) no representa 1.000 empresas concurrentes.

## 7. Plan sugerido (para decidir tras tu autorización; nada se ejecuta aún)

| Prioridad | Acción | Tipo de riesgo |
|---|---|---|
| 1 | Confirmar y exigir respaldo externo cifrado + simulacro de restauración (C-1) | Bajo |
| 2 | No registrar enlaces/tokens en logs (A-4) | Bajo |
| 3 | `compression` 1.8.2 o desactivarla (A-5) | Bajo |
| 4 | Medir el VPS en solo lectura (sección 6) | Ninguno |
| 5 | Consulta de duplicados de NCF en datos reales (solo lectura) y luego índice único (A-3) | Medio |
| 6 | Job de conciliación de totales (A-2) | Bajo |
| 7 | Prueba de carga multiempresa y límites de tiempo (A-1, M-7) | Bajo |
| 8 | Migraciones versionadas (M-1) | Medio |
| 9 | Auditoría por empresa (M-8) y barrido automático de aislamiento (M-2) | Bajo |
| 10 | Replicación continua / evaluar PostgreSQL antes de superar ~500 empresas (C-1, A-1) | Alto |

## 8. Estado de ejecución (2026-10-21)

Autorizadas y aplicadas las prioridades 1-3 (sin tocar producción ni el VPS; 105/105 pruebas del servidor en verde):
- **C-1 (parcial):** en producción el servidor ya no arranca sin `BACKUP_RCLONE_REMOTE` y una `BACKUP_ENCRYPTION_KEY` válida (`server/src/secrets.js`). Esto **no** sustituye la replicación continua ni el simulacro de restauración, y sigue sin verificarse que el respaldo externo funcione en el VPS.
- **A-4:** en producción, sin SMTP el log solo registra destinatario y asunto (`server/src/mailer.js`); en desarrollo conserva el cuerpo.
- **A-5 (parcial):** `compression` 1.8.2. Sigue abierto `node-forge`.
- **Atención al desplegar:** hay que definir ambas variables de respaldo en Dokploy antes de la primera subida, o el contenedor no arrancará.

### Prioridades 5 y 6 (2026-10-21)
- **Conciliación de totales (A-2):** nuevo `server/src/reconcile.js` + `scripts/reconcile-totals.mjs`. Solo lectura (abre la base con `readOnly`, no migra). Compara encabezado vs líneas, `paid` vs pagos/anticipos/notas/retenciones (misma fórmula que `recalcSalesDoc`), estado vs pagado, asientos descuadrados o vacíos, pagos sobreasignados y NCF repetidos. Salida 0/1/2 para cron. Cubierto con 3 pruebas (105 → 108 en verde).
- **NCF duplicados (A-3), solo sobre copias locales:** sin duplicados en la copia de desarrollo ni en 7 respaldos locales (las bases son diminutas: ≤ 19 documentos). **Esto no demuestra que producción esté libre de duplicados**; hay que correr el script sobre un respaldo real de producción antes de proponer el índice único.
- **Hallazgo de la conciliación:** en `devs_erp.db.bak-20261015-datos-reales`, un gasto menor anulado (`purchase_docs` id 3) conserva `paid=500` aunque su único pago está anulado (esperado 0). Impacto bajo (documento anulado), pero indica que anular el pago no recalcula un documento ya anulado. Sin corregir.
- No cubierto: conciliación contra el mayor (documento ↔ asiento), inventario ↔ movimientos, ni la frecuencia automática (el script está listo para cron; no se programó en el proceso web por M-6).

## 9. Pendiente de tu autorización

Esta fase terminó. Ninguna corrección fue aplicada. Indícame qué prioridades autorizas y si me das acceso de solo lectura al VPS para completar la sección 6.
