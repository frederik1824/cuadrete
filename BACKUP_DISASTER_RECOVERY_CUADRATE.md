# Respaldos y recuperación ante desastres de CUÁDRATE.cloud

Fecha: 2026-10-21 · Rama: `feature/cuadrate-simple-advanced` · Continúa [AUDITORIA_GENERAL_CUADRATE.md](AUDITORIA_GENERAL_CUADRATE.md) (hallazgo C-1) y [INTEGRIDAD_FINANCIERA_CUADRATE.md](INTEGRIDAD_FINANCIERA_CUADRATE.md).
Fase: **solo diagnóstico y diseño**. No se ejecutó ninguna restauración sobre bases reales, no se borró ningún respaldo y no se tocó producción ni el VPS. Los experimentos usaron bases temporales sintéticas dentro del directorio temporal de la sesión.

> **Principio rector:** una copia no está validada hasta que se restauró con éxito en un entorno aislado y la aplicación arrancó sobre ella. En este informe ninguna copia existente puede darse por validada: no hay evidencia de que alguna vez se haya hecho un ensayo (§2, BD-4).

## 0. Resumen ejecutivo

| | |
|---|---|
| **Situación hoy** | Una base SQLite con respaldo diario local (`VACUUM INTO`, integridad verificada), retención 14 diarios / 8 semanales / 6 mensuales, y envío externo cifrado con `rclone` **solo si** se configuran variables. La capacidad real de restauración **no está demostrada**. |
| **Riesgo principal** | **El contenedor de producción no incluye `rclone`** (`Dockerfile`, 0 menciones). Con el envío externo configurado, cada intento falla; el fallo deja una copia local por intento y el programador reintenta cada hora, **acumulando copias completas hasta llenar el disco** (reproducido, BD-1). Hasta corregirlo, la copia externa funciona solo si se usan los respaldos de volumen de Dokploy, que no son consistentes con una base SQLite en uso (BD-2). |
| **RPO actual** | Hasta 24 h (más, si el envío externo no funciona). |
| **RTO actual** | **No medido.** Estimación: 2 a 6 h para un VPS nuevo, con supuestos (§9). |
| **Recuperación individual por empresa** | **No existe** (base compartida; no hay herramienta de extracción/reimportación). |
| **Recomendación** | Nivel 2 «Estándar» (§8): réplica continua del WAL a almacenamiento de objetos con versionado e inmutabilidad + snapshot diario cifrado en un segundo proveedor + ensayos mensuales automatizados. RPO objetivo ≤ 5 min y RTO ≤ 90 min. |

## 1. Qué hay hoy (auditoría de los 10 puntos pedidos)

| # | Punto | Estado | Evidencia |
|---|---|---|---|
| 1 | Respaldos de bases | `VACUUM INTO` a archivo, con `PRAGMA integrity_check` de la copia; registro en `backup_log`; no sobrescribe (reintenta con otro nombre) | `server/src/backup.js:37-90` |
| 2 | Documentos, imágenes y archivos | **No hay archivos fuera de la base**: imágenes de ítems (`item_images.data`, WebP en base64) y logos (`companies.logo`) viven en la base; los PDF se generan al vuelo; los XML e-CF están en `sales_docs.ecf_xml`. Un solo respaldo cubre todo, pero las imágenes inflan la base y las copias | `server/src/images.js:16-29`, `db.js:797,877` |
| 3 | Ubicación | Local en `BACKUP_DIR` (`/data/backups`, mismo volumen que la base). Externa solo con `BACKUP_RCLONE_REMOTE` | `Dockerfile`, `backup.js:10`, `backup.js:81` |
| 4 | Frecuencia | Una vez al día: el programador revisa cada hora y crea otro si el último correcto tiene ≥ 24 h | `backup.js:183-199` |
| 5 | Retención | Local: 14 diarios + 8 domingos + 6 primeros de mes; nunca borra el último íntegro. Remota: 180 días por defecto (`BACKUP_REMOTE_RETENTION_DAYS`), borrada **desde el VPS** con `rclone delete --min-age` | `backup.js:136-181`, `backup-offsite.js` |
| 6 | Cifrado | Copia externa: AES-256-GCM de todo el archivo, clave de 32 bytes en `BACKUP_ENCRYPTION_KEY`; cifrado en tránsito lo da el transporte de `rclone`. Copias locales: **sin cifrar** (directorio `0700`) | `backup-offsite.js:11-35` |
| 7 | Credenciales y permisos | La configuración de `rclone` y la clave viven en el VPS/entorno; no hay separación entre credencial de escritura y de borrado; no verificado cómo se custodian | `backup-offsite.js`; sin acceso al VPS |
| 8 | Monitoreo y alertas | Alerta si no hay respaldo correcto en 26 h o si falló el último; correo a `PLATFORM_ALERT_EMAIL` (con throttle de 1 h); latido opcional `HEARTBEAT_URL` | `alerts.js:26-37,54-60` |
| 9 | Capacidad de restauración | `scripts/restore.mjs` (descifra, verifica integridad, no sobrescribe) y `scripts/restore-drill.mjs`; documentado en `docs/RESPALDOS_Y_RESTAURACION.md`. **No existe `docs/bitacora-respaldos/`**: no hay ensayo registrado | `scripts/`, `docs/` |
| 10 | Riesgo de copias solo en el VPS | Alto mientras el envío externo no funcione (§2, BD-1/BD-2) | — |

## 2. Hallazgos

### BD-1 — El envío externo no puede funcionar en el contenedor y su fallo llena el disco (Alto)
- **Evidencia 1:** el `Dockerfile` no instala `rclone` (0 menciones); `runRclone` lanza «rclone no está instalado» (`backup-offsite.js:43`).
- **Evidencia 2 (experimento, base temporal):** con `BACKUP_RCLONE_REMOTE` configurado y `rclone` ausente, **4 intentos dejaron 4 copias completas locales** y el programador sigue contando **0 respaldos correctos**, de modo que volvería a crear otra en cada ciclo horario. La retención solo borra respaldos «correctos», así que las copias de error nunca se limpian (`backup.js:79-90`, `:136-181`).
- **Consecuencia:** con una base de, p. ej., 5 GB, 24 intentos/día = 120 GB/día → el disco de 48 GB del VPS se llena en horas, la base deja de poder escribir y **toda la plataforma cae** (la alerta de disco bajo avisa, pero el daño es inmediato). Aplica a cualquier fallo del destino externo (credenciales vencidas, red, cuota), no solo a `rclone` ausente.
- **Agravante:** la exigencia que se añadió el 2026-10-21 (`BACKUP_RCLONE_REMOTE` y `BACKUP_ENCRYPTION_KEY` obligatorios en producción) hace que la ruta externa sea la normal en producción; sin `rclone` en la imagen cada respaldo fallará.
- **Solución:** (a) instalar `rclone` en la imagen (o usar otro transporte); (b) tratar «copia local correcta + envío pendiente» como estado propio: conservar **una** copia local por día, reintentar solo el envío con retroceso exponencial y alertar; (c) incluir las copias con error en la retención; (d) tope de espacio (no crear copias si queda menos de X de disco libre). **Riesgo de aplicar:** bajo-medio (toca el programador de respaldos; probar con fallos simulados).

### BD-2 — Las copias dependen del mismo VPS y de un volumen en uso (Alto)
- Las copias locales están en `/data/backups`, **el mismo volumen** que la base: un fallo del disco, un borrado accidental del volumen o un compromiso del VPS las destruye junto con la base.
- La alternativa documentada («respaldos de volumen de Dokploy hacia S3/rclone», `docs/DESPLIEGUE_DOKPLOY.md`) copia archivos del volumen **mientras SQLite los escribe**: sin usar la API de respaldo de SQLite no hay garantía de consistencia entre el archivo principal y el WAL. **No debe considerarse una copia válida** hasta que se demuestre una restauración de ese tipo de copia.
- **Solución:** estrategia 3-2-1 (§4) con copias fuera del VPS y en otro proveedor.

### BD-3 — RPO de 24 horas (Alto)
Un respaldo diario implica perder hasta un día de facturas, pagos y comprobantes fiscales ya emitidos (los NCF no se pueden reemitir). Ver §5 y §8 para réplica continua.

### BD-4 — Restauración no demostrada (Alto)
- **No hay bitácora de ensayos** (`docs/bitacora-respaldos/` no existe) ni evidencia de que `restore-drill.mjs` se haya ejecutado.
- El ensayo actual restaura solo el **respaldo local más reciente**: si es `.enc` (el externo) **no compara conteos** (`compared_to_source = false`) y nunca prueba la ruta completa «descargar del remoto → descifrar → comprobar → arrancar la aplicación → ejecutar la conciliación».
- Comprueba `integrity_check` y conteos de tablas, no que **la aplicación arranque** sobre la copia ni que los datos sean coherentes (`reconcile.js` existe pero no se usa en el ensayo).
- **Custodia de claves:** `BACKUP_ENCRYPTION_KEY` única, sin identificador de versión en el formato (`DEVSERP1`), sin rotación ni procedimiento de custodia. **Perder esa clave, o `SECRETS_ENCRYPTION_KEY` / `MFA_ENCRYPTION_KEY`, deja irrecuperables** las copias cifradas, los certificados `.p12`, las claves SMTP y los secretos 2FA contenidos en una restauración (el propio documento de despliegue lo advierte).
- **Solución:** ensayo automatizado y registrado (§9) y custodia formal de claves (§6).

### BD-5 — Sin protección contra borrado malicioso ni ransomware (Alto)
La retención remota se ejecuta **desde el VPS** con `rclone delete --min-age` (`backup-offsite.js`): la misma credencial que sube puede borrar. Quien comprometa el VPS (o el contenedor) puede borrar la base, las copias locales **y** las remotas. No hay versionado ni bloqueo de objetos garantizados. **Solución:** credencial de solo escritura en el VPS, retención por reglas del proveedor, inmutabilidad (Object Lock/versionado) y una copia que el VPS no pueda tocar (§4).

### BD-6 — Respaldo síncrono y en memoria (Medio, escala)
- **Medido en esta máquina (no en el VPS):** `VACUUM INTO` de una base de 235 MB tardó 448 ms y **bloqueó por completo el hilo del servidor** (el temporizador no avanzó ni un ciclo durante la copia). En un VPS con disco más lento, y con bases de varios GB, serían decenas de segundos sin atender a **ninguna empresa**.
- `encryptBackup` lee el archivo completo a memoria (`fs.readFileSync`) y lo cifra en un buffer; con el límite de memoria de 768 MB planeado para el contenedor, una base de más de unos cientos de MB hará fallar el envío.
- **Solución:** copia en línea no bloqueante (la API `backup()` de `node:sqlite` está disponible en la versión usada, o una conexión de solo lectura en un hilo de trabajo) y cifrado/envío en streaming.

### BD-7 — Monitoreo atado al sistema que protege (Medio)
`backup_log` vive **dentro** de la base; las alertas salen del mismo proceso y del mismo SMTP; si el proceso o el VPS caen, nadie avisa. El latido externo (`HEARTBEAT_URL`) existe pero es opcional. **Solución:** monitor externo tipo «dead man's switch» y verificación independiente del lado del almacenamiento externo (antigüedad y tamaño del último objeto).

### BD-8 — Imágenes y logos dentro de la base (Medio, escala)
Al estar en la base, las imágenes dominan su tamaño y se multiplican por **28 copias completas** retenidas (14 + 8 + 6). No se pueden respaldar ni recuperar por separado. **Solución:** mover imágenes a almacenamiento de objetos por empresa (o a archivos con su propio respaldo incremental), o aceptar el costo (§8).

### BD-9 — No existe recuperación individual por empresa (Alto, operativo)
Con una base compartida, restaurar una sola empresa exige extraer sus filas de un respaldo restaurado en aislamiento y reinsertarlas en la base viva con **remapeo de identificadores** (los `id` son autoincrementales y hay claves foráneas entre decenas de tablas) y sin chocar con numeración fiscal, correos únicos ni períodos cerrados. No hay herramienta para eso. Solo existe una exportación lógica de la empresa (`exportCompany`, `legal.js`), útil para entrega de datos, no para restaurar.

### BD-10 — Despliegues sin respaldo previo ni migraciones versionadas (Medio)
El esquema cambia al arrancar (`addColumn`, `CREATE … IF NOT EXISTS`), sin `PRAGMA user_version` ni respaldo automático previo; revertir la imagen en Dokploy no revierte el esquema ni los datos. Hay `make-staging-copy.mjs` (copia anonimizada) pero no un paso obligatorio de «respaldar, verificar y desplegar».

### BD-11 — Copias locales sin cifrar (Bajo-Medio)
Las copias locales contienen hashes de contraseña, tokens de sesión hasheados, certificados cifrados y datos fiscales de todas las empresas, en claro, en `/data/backups` (directorio `0700`; legibles para el administrador del VPS, snapshots del proveedor y cualquiera con acceso al volumen). Mitigado en parte por el acceso restringido y porque la API de descarga es solo de superadministrador con 2FA.

### BD-12 — Retención remota fija (Bajo)
180 días por defecto y sin escalones (diario/semanal/mensual) ni copia de larga duración. Una corrupción silenciosa de más de 180 días no tendría copia previa.

## 3. Qué funciona bien (verificado)
- La copia usa una API de SQLite apta para bases en uso (`VACUUM INTO`) y comprueba la integridad de **cada copia**; si falla la comprobación, la copia se descarta.
- Nunca se borra el último respaldo íntegro; la política de retención escalonada local está implementada y probada (`backup.test.js`).
- El cifrado externo es autenticado (AES-GCM, etiqueta verificada al descifrar); el descifrado rechaza archivos alterados o clave incorrecta.
- `restore.mjs` no sobrescribe la base viva sin `--confirm` ni crea el destino si existe; verifica integridad antes de dejar la copia en su sitio.
- Descarga de respaldos solo para superadministrador con 2FA y con auditoría (corregido el 2026-10-21).
- Alerta de respaldo atrasado (26 h), de fallo y de poco disco.

## 4. Arquitectura objetivo (3-2-1)

```
                     ┌────────────────────────── VPS de producción (A) ──────────────────────────┐
  Clientes ──HTTPS──▶│ CUÁDRATE (Node)  ──▶  SQLite (WAL)  ◀── Copia 1: base viva (disco local)   │
                     │        │                    │                                               │
                     │        │                    ├── réplica continua del WAL (segundos) ────────┼──▶ [Objetos X]  Copia 2
                     │        │                    │                                               │      versionado + bloqueo
                     │        └─ respaldo diario ──┴── snapshot consistente (API de respaldo) ─────┼──▶ cifrado en cliente
                     └──────────────────────────────────────────────────────────────────────────┘        (clave fuera del VPS)
                                                                                                          │
                                       ┌──────────── servidor/tarea independiente (B) ───────────┐       ▼
                                       │ JALA copias de [Objetos X] cada día ──▶ [Objetos Y]     │   Copia 3 (otro proveedor,
                                       │ (el VPS A no tiene credenciales sobre Y)                │   otra cuenta, inmutable 30 d)
                                       │ Ensayo mensual: restaura, arranca la app, concilia      │
                                       └─────────────────────────────────────────────────────────┘
```

| Capa | Qué | Dónde | Frecuencia | Retención | Protección |
|---|---|---|---|---|---|
| Copia 1 | Base viva | Disco del VPS A | continua | — | Snapshots del proveedor (capa extra; **no** se confía solo en ella) |
| Copia 2 | Réplica continua del WAL (Litestream o equivalente) | Almacenamiento de objetos compatible S3 (proveedor X) | ~1 s a 1 min | 30 días en línea con recuperación a punto en el tiempo | Credencial **solo escritura**; versionado; Object Lock |
| Copia 2b | Snapshot diario consistente, cifrado en cliente | Mismo proveedor X, otro «bucket» | diaria | 35 diarios, 12 mensuales, 5 anuales (escalonada) | Reglas de ciclo de vida del proveedor (no borra el VPS) |
| Copia 3 | Réplica **jalada** por un servidor/tarea de otro proveedor | Proveedor Y, otra cuenta y región | diaria | 90 días inmutable + mensual 2 años | El VPS A no puede alcanzarla |
| Exportación lógica por empresa | JSON por empresa (`exportCompany`) | Proveedor X/Y, cifrada | semanal | 12 semanas | Sirve para recuperación individual parcial (§7) |

- **3-2-1 viable:** 3 copias (viva + X + Y), 2 medios/proveedores distintos, 1 fuera del VPS y fuera de su cuenta. El «1 offline/inmutable» se cubre con Object Lock o una copia jalada sin credenciales en el VPS.
- **Consistencia con la aplicación activa:** copias solo con la API de respaldo de SQLite (`VACUUM INTO` o `backup()` de `node:sqlite`), **nunca** copiando `.db` y `-wal` a mano ni con snapshots de volumen sin coordinar; la réplica continua del WAL tampoco bloquea. Verificar `PRAGMA integrity_check` y una suma de verificación (SHA-256) de cada copia antes de darla por buena.
- **Cifrado:** en tránsito TLS (S3/rclone por HTTPS); en reposo **cifrado en cliente** antes de salir del VPS (el formato debe llevar identificador de versión de clave y soportar rotación); también cifrado en reposo del lado del proveedor como segunda capa. Las claves viven fuera del VPS (gestor de secretos y una copia sellada con un segundo custodio).
- **Credenciales:** (1) VPS A: solo `PutObject` en el bucket de la réplica; sin `Delete`, sin `List` más allá de lo necesario. (2) Servidor B: lectura de X y escritura en Y; credencial propia. (3) Operador humano: restauración y administración, con 2FA y sin uso diario. Rotación semestral y tras cualquier incidente.
- **Protección contra eliminación maliciosa:** versionado + Object Lock (modo gobernanza al inicio; cumplimiento para la copia de larga duración si el proveedor lo soporta) y borrado solo por ciclo de vida del proveedor.

## 5. Periodicidad recomendada

| Elemento | Periodicidad |
|---|---|
| Réplica continua del WAL | 1 s a 1 min |
| Snapshot completo consistente (cifrado, con SHA-256) | cada 24 h y **antes de cada despliegue** |
| Exportación lógica por empresa | semanal |
| Verificación automática de integridad de la última copia en el almacén externo | diaria |
| Ensayo de restauración completo (descargar → descifrar → restaurar → arrancar la app → `reconcile` → pruebas de humo) | **mensual**, y tras cualquier cambio de esquema, proveedor o clave |
| Simulacro de pérdida total del VPS (medir RTO) | trimestral |
| Simulacro de pérdida de clave | anual |
| Revisión de credenciales y rotación | semestral |

## 6. Custodia de claves y secretos (indispensable para restaurar)

Sin estos secretos, una copia restaurada **no sirve**: `BACKUP_ENCRYPTION_KEY` (descifrar copias), `SECRETS_ENCRYPTION_KEY` (certificados `.p12` y contraseñas SMTP guardados en la base), `MFA_ENCRYPTION_KEY` (secretos 2FA), credenciales del almacén y de SMTP. Procedimiento: inventario cifrado de secretos guardado **fuera del VPS** en un gestor de secretos y una copia sellada con un segundo custodio; versionar las claves (`v1`, `v2`…) y conservar las anteriores mientras existan copias que las usen (el sistema ya soporta versiones de `SECRETS_ENCRYPTION_KEY`; el formato de respaldo aún no). Probar el acceso a las claves **como parte del ensayo mensual**.

## 7. Recuperación individual por empresa

Hoy no es posible (BD-9). Dos caminos, no excluyentes:

1. **Corto plazo — herramienta de extracción y reimportación (nueva):** restaurar el respaldo en un entorno aislado; extraer las filas de la empresa siguiendo el grafo de claves foráneas (la exportación `exportCompany` de `legal.js` ya recorre ese grafo); reinsertarlas en la base viva con **remapeo de identificadores** y prefijo/estado «recuperada», sin tocar la numeración fiscal ni períodos cerrados, y previa validación con `reconcile`. Riesgos: complejidad alta (decenas de tablas), correos únicos de usuarios, NCF ya emitidos después del respaldo, y la necesidad de pausar a esa empresa durante la fusión. Requiere diseño aparte y pruebas con datos sintéticos.
2. **Largo plazo — una base por empresa o por grupo de empresas** (ver el informe de arquitectura escalable): restaurar una empresa pasa a ser sustituir un archivo y sus WAL, con RTO por empresa de minutos. Es el cambio estructural que más simplifica este punto.
3. **Mientras tanto:** la exportación lógica semanal por empresa (§4) permite recuperar **datos** (no restaurar el sistema) y entregárselos a la empresa.

## 8. Objetivos RPO/RTO por nivel de servicio, costos y limitaciones

**Supuestos (a validar; los precios cambian y deben confirmarse con cada proveedor):** el tamaño de la base por empresa se estima en 20 a 200 MB al año (muy sensible a las imágenes); almacenamiento de objetos entre USD 5 y 25 por TB-mes; un VPS adicional entre USD 10 y 40 al mes; PostgreSQL administrado entre USD 50 y 300 o más al mes según tamaño y alta disponibilidad. Son **estimaciones, no mediciones**; la restauración se estima con 50 a 200 MB/s de disco/red y un tamaño de base de 1 a 50 GB.

| Nivel | Qué incluye | RPO | RTO | Costo adicional mensual (orden de magnitud) | Limitaciones |
|---|---|---|---|---|---|
| **0 — Hoy** | Copia diaria local; externa solo si se configura (no funciona en la imagen actual) | hasta 24 h (o más) | no medido; 2 a 6 h estimado | ~0 | Todo en el VPS; sin ensayos |
| **1 — Básico** | Snapshot diario cifrado fuera del VPS + ensayos mensuales | 24 h | 2 a 6 h (VPS nuevo + restauración) | USD 1 a 10 | Pérdida de hasta un día de operaciones fiscales |
| **2 — Estándar (recomendado)** | Nivel 1 + réplica continua del WAL con recuperación a punto en el tiempo + copia 3 en otro proveedor | ≤ 1 a 5 min | 30 a 90 min (descarga + restauración + arranque) | USD 10 a 60 | RTO crece con el tamaño de la base; un solo escritor; sin conmutación automática |
| **3 — Alto** | Nivel 2 + VPS en espera en otro proveedor/región con restauración continua | ≤ 1 min | 5 a 20 min (conmutación manual de DNS/proxy) | USD 40 a 150 | Complejidad operativa; riesgo de «cerebro dividido» si se enciende sin apagar el principal |
| **4 — Crítico** | Servicio administrado de base de datos con alta disponibilidad y recuperación a un punto en el tiempo | ~0 a 5 min | minutos | USD 100 a 600 o más | Implica migrar de SQLite a PostgreSQL (proyecto mayor, ver arquitectura) |

- **Escalamiento del almacenamiento de copias completas:** con la política actual (28 copias completas retenidas) y 50 MB por empresa y año, 1.000 empresas → ~50 GB de base → ~1,4 TB en copias; 5.000 empresas → ~250 GB → **~7 TB** en copias completas (supuestos). La política de «copias completas» no escala: el diseño debe pasar a **réplica continua + pocas copias completas** (Nivel 2).
- **Costos que el cuadro no incluye:** tiempo de operación del ensayo mensual y del simulacro trimestral, egreso de datos en las restauraciones, y el desarrollo de las herramientas nuevas.

## 9. Procedimientos de restauración (borradores a validar en ensayo)

**Regla común:** nunca restaurar sobre el archivo vivo; restaurar a un archivo nuevo, verificar, y solo entonces sustituir con la aplicación detenida y conservando la base dañada para diagnóstico.

**A. Corrupción de la base (`integrity_check` falla o errores de disco)**
1. Detener la aplicación y **conservar** base, `-wal` y `-shm`.
2. Elegir la última copia íntegra (réplica continua o snapshot) del almacén externo; verificar SHA-256.
3. Restaurar a un archivo nuevo en un directorio aislado (`scripts/restore.mjs`), `integrity_check`, `reconcile` y arranque de la aplicación en modo de prueba.
4. Sustituir, arrancar, revisar `/api/health`, conciliación y una venta de prueba. Anotar en la bitácora.

**B. Error humano (borrado o cambio accidental de datos de una empresa)**
1. Identificar la hora del error y los datos afectados.
2. Restaurar a **punto en el tiempo** (Nivel 2) o al snapshot anterior en un entorno aislado.
3. Extraer los registros afectados (herramienta de §7) y reinsertarlos; si es una sola empresa, usar la exportación lógica como referencia.
4. Validar con `reconcile` y con el responsable de la empresa antes de cerrar.

**C. Pérdida del VPS**
1. Provisionar un VPS nuevo (Dokploy + volumen) con la imagen conocida y verificada.
2. Recuperar los **secretos** del gestor externo (§6).
3. Restaurar la base desde el almacén externo (réplica continua hasta el último segundo, o snapshot).
4. Cambiar DNS/proxy; comprobar salud, conciliación, correo y respaldo siguiente. Medir y registrar el RTO.

**D. Despliegue fallido**
1. Antes de cada despliegue: snapshot consistente verificado (SHA-256 + `integrity_check`) y registro de la versión del esquema.
2. Si falla sin tocar datos: revertir la imagen en Dokploy.
3. Si falla después de una migración de datos: **no** revertir solo la imagen; evaluar restaurar el snapshot previo al despliegue en un entorno aislado y decidir con el propietario.
4. Para evitarlo: migraciones versionadas con patrón «expandir y contraer» (agregar sin quitar; quitar solo en un despliegue posterior).

**E. Incidente de seguridad (compromiso o ransomware)**
1. Aislar el VPS; **no** apagar sin preservar evidencia (copiar base y registros).
2. Rotar todas las credenciales y claves expuestas (almacén, SMTP, claves de cifrado con nueva versión), invalidar sesiones.
3. Restaurar en un VPS limpio desde una copia **anterior al compromiso** (por eso la inmutabilidad y los puntos en el tiempo); comparar datos con la conciliación.
4. Notificar según las obligaciones legales aplicables.

## 10. Pruebas de verificación (diseño; la implementación la haría Codex tras tu autorización)

| # | Prueba | Criterio de éxito |
|---|---|---|
| V1 | **Ensayo completo automatizado**: descargar la última copia del almacén externo, descifrar, comprobar SHA-256 e `integrity_check`, restaurar en directorio aislado, arrancar la aplicación en un contenedor de prueba, ejecutar `reconcile`, iniciar sesión y generar un reporte | Todo en verde y registro en bitácora firmado con fecha |
| V2 | Falla simulada del destino externo (credencial inválida, red caída) | Una sola copia local por día, reintentos con retroceso, alerta, **sin acumulación de copias** (hoy falla, BD-1) |
| V3 | Copia corrupta a propósito (byte alterado) y clave equivocada | La restauración la rechaza con mensaje claro; el ensayo la detecta |
| V4 | Pérdida de clave simulada | El procedimiento de §6 recupera la clave desde la custodia en un tiempo medido |
| V5 | Recuperación a un punto en el tiempo (Nivel 2): borrar datos de prueba y restaurar a un instante anterior | Los datos reaparecen; el resto no cambia |
| V6 | Recuperación individual por empresa (herramienta de §7) con datos sintéticos de dos empresas | La empresa se recupera sin alterar a la otra y `reconcile` da 0 hallazgos |
| V7 | Simulacro de pérdida del VPS (trimestral) | RTO medido ≤ objetivo del nivel contratado |
| V8 | Despliegue con migración fallida simulada | Se restaura el snapshot previo y la aplicación vuelve al estado anterior |
| V9 | Detección independiente: apagar el proceso y comprobar que el monitor externo alerta | Alerta externa en el plazo definido |
| V10 | Inmutabilidad: intentar borrar/sobrescribir un objeto con la credencial del VPS | Rechazado por el proveedor |

**Bitácora:** cada ensayo registra fecha, copia usada, duración por fase (descarga, descifrado, restauración, arranque, conciliación), resultado y responsable en `docs/bitacora-respaldos/` (hoy no existe).

## 11. Prioridades y dependencias

| P | Acción | Cubre | Esfuerzo | Riesgo | Requiere tu autorización especial |
|---|---|---|---|---|---|
| B1 | Instalar `rclone` en la imagen y rediseñar el estado «copia local correcta + envío pendiente» con tope de espacio y reintentos | BD-1 | Bajo-medio | Bajo-medio | No (corrección) |
| B2 | Crear el almacenamiento externo (proveedor, cuenta, credenciales de solo escritura) y activarlo | BD-2, BD-5 | Bajo | Bajo | **Sí** (cuentas, costos, claves) |
| B3 | Ensayo automatizado V1 + bitácora + monitor externo (latido) | BD-4, BD-7 | Medio | Bajo | Parcial (cuenta del monitor) |
| B4 | Custodia formal de claves y versionado de la clave de respaldo | BD-4 | Bajo | Bajo | **Sí** (decisión de custodios) |
| B5 | Respaldo en línea no bloqueante y cifrado/envío en streaming | BD-6 | Medio | Medio | No |
| B6 | Réplica continua del WAL con recuperación a punto en el tiempo | BD-3 | Medio | Medio | **Sí** (costo e infraestructura) |
| B7 | Copia 3 jalada en otro proveedor + inmutabilidad | BD-5, BD-12 | Medio | Bajo | **Sí** |
| B8 | Respaldo previo obligatorio a cada despliegue + migraciones versionadas | BD-10 | Medio | Medio | Esquema (`user_version`): **Sí** |
| B9 | Herramienta de recuperación individual por empresa | BD-9 | Alto | Medio | **Sí** (diseño) |
| B10 | Mover imágenes/logos a almacenamiento de objetos | BD-8 | Alto | Medio | **Sí** (migración de datos) |

Orden recomendado: **B1 (urgente) → B2 → B3 → B4 → B6 → B7 → B5 → B8 → B9/B10**. Dependencias: B3 requiere B2 (algo que restaurar fuera del VPS); B6 y B7 requieren B2; B9 conviene decidirla junto con la decisión de arquitectura (una base por empresa lo hace innecesario); B10 se coordina con B5 (reduce el tamaño de las copias).

## 12. Qué no se verificó

- **El VPS y producción:** no tuve acceso. No sé qué hay realmente en `/data/backups`, si `rclone` está instalado fuera de la imagen, qué destino externo existe, si los respaldos de volumen de Dokploy están activos, el tamaño real de la base, el espacio libre ni si el proveedor ofrece snapshots.
- **Ninguna restauración real:** no se restauró ningún respaldo real ni se validó que la aplicación arranque sobre uno; no existe evidencia previa de ello.
- **Rendimiento en el VPS:** la medición de `VACUUM INTO` fue en esta máquina de desarrollo, con una base sintética de 235 MB.
- **Costos y tiempos de restauración:** son estimaciones con los supuestos indicados, no mediciones.
- **Herramientas de réplica continua:** no se probaron con CUÁDRATE; la compatibilidad con `node:sqlite` y el WAL actual debe validarse en un entorno aislado antes de decidir.

## 13. Pendiente de tu autorización

Esta fase es solo diagnóstico. Lo más urgente es **B1** (evita llenar el disco si el envío externo falla) y B2 (tener realmente una copia fuera del VPS). Indica cuáles autorizas; para cada una preparo la instrucción técnica con criterios de aceptación y la delego a Codex, y reviso su diff y sus pruebas antes de aprobar. Las que requieren cuentas, costos o custodia de claves (B2, B4, B6, B7, B10) necesitan tu decisión específica.

## 14. Estado de ejecución (2026-10-21)

**BD-1 / PM-C1 implementado por Codex y revisado por Claude** (rama `fix/pm-c1-respaldos`): `rclone` instalado en la imagen (`rclone 1.60.1` de Debian bookworm); si el envío externo falla, la copia local verificada queda como correcta con la marca «externo: pendiente» (campo `detail`, sin cambios de esquema) y solo se reintenta el envío con retroceso exponencial; la retención protege la copia pendiente más reciente; guarda de espacio libre; tiempo límite de `rclone` (15 min); alerta `backup-offsite`.
- **Verificado:** suite 143/143 verde; prueba de extremo a extremo con `rclone` realmente ausente: 48 ciclos horarios → 2 copias locales (una por día), 0 errores, alertas `backup-offsite` y `scheduler-error` activas.
- **No verificado:** `docker build` y `rclone version` en la imagen (el demonio de Docker no estaba disponible; el paquete sí existe en bookworm); ningún envío contra un destino remoto real.
- **Riesgo residual conocido:** el envío sigue usando `spawnSync`: mientras `rclone` sube (o espera el tiempo límite de hasta 15 min) el hilo del servidor queda bloqueado, y los reintentos son por hora. Se resuelve con PM-C6 (envío asíncrono/en hilo de trabajo). `GET /api/backups` ahora incluye `detail`, que puede mostrar el mensaje de error de `rclone` al superadministrador.
