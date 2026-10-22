# Checklist de decisiones del propietario — CUÁDRATE

Fecha: 2026-10-21 · Referencia: las 23 decisiones marcadas «Aprob. = Sí» en [PLAN_MAESTRO_SEGURIDAD_CUADRATE.md](PLAN_MAESTRO_SEGURIDAD_CUADRATE.md).
**Cómo usar este documento:** en la sección B marca con una **X** la opción que eliges (o escribe la tuya). La sección A son decisiones que **ya tomé yo** con la autorización que diste («hacer lo más recomendado»); no tienes que hacer nada salvo objetarlas. Nada de lo de aquí se despliega a producción sin tu aprobación adicional.

**Alcance congelado por ti:** la facturación electrónica sigue en **demo** y no se toca. Quedan fuera: PM-A1 (validar el receptor e-CF con certificados reales), PM-A10 en su parte de firma (`node-forge`) y PM-B3 (envío e-CF concurrente). Consecuencia que debes conocer: la vulnerabilidad de `node-forge` sin parche sigue abierta, pero solo afecta a la lectura del certificado `.p12` y a la firma e-CF, que están en demo.

---

## A. Decisiones que ya tomé yo (recomendadas) — objétalas si no estás de acuerdo

| Ref. | Decisión del plan | Lo que decidí | Por qué |
|---|---|---|---|
| PM-D1 | ¿Aprobar índices (cambio de esquema aditivo)? | **Sí.** Índices con `CREATE INDEX IF NOT EXISTS`, medidos antes y después | Ganancia medida de 10–35×, reversible con `DROP INDEX`, no cambia datos |
| PM-C8 | ¿Migraciones versionadas (`PRAGMA user_version`) y respaldo previo a cada despliegue? | **Sí**, tras PM-D1–D4 | Prerrequisito de todo cambio de esquema posterior |
| PM-B5 | ¿Llaves de idempotencia (tabla + cliente)? | **Sí**, más adelante; el cliente solo añade una cabecera, **sin cambiar la apariencia** | Evita facturas y NCF duplicados por reintentos; excluye e-CF |
| PM-B6 (fase 1) | ¿Bitácora de auditoría por empresa? | **Sí** (solo inserción, con cadena de hashes) | Hoy no hay forma de saber quién cambió qué |
| PM-B6 (fase 2) | ¿Anulaciones por contra-asiento (cambia el modelo contable)? | **No por ahora** | Requiere revisión de tu contador; riesgo alto. Queda diferida |
| PM-B7 | Índices únicos de numeración: ¿qué hacer con duplicados existentes? | **Crear el índice solo si no hay duplicados; si los hay, no crearlo y registrar el hallazgo**; nunca borrar ni modificar documentos | No puedo ver tus datos reales; evita decisiones contables a ciegas |
| PM-B9 | ¿Migrar importes a centavos enteros? | **No por ahora** (diferida) | Riesgo muy alto; se reevaluará con la bitácora y la conciliación programada funcionando |
| PM-C9 | ¿Herramienta de recuperación individual por empresa? | **Diferida**; mientras tanto, exportación lógica semanal por empresa (ya existe `exportCompany`) | Una base por empresa (Etapa 2) la volvería trivial |
| PM-C10 | ¿Mover imágenes fuera de la base? | **Diferida** hasta tener almacenamiento externo (PM-C2) | Es una migración de datos; no antes de tener respaldo externo probado |
| PM-A12 | ¿Sesión en cookie `HttpOnly`? | **Diferida** (después de Fases C y D) | Cambia el modelo de autenticación; riesgo medio-alto |
| PM-E1 a E4 | Etapas de arquitectura (contexto por empresa, archivos por empresa, servidores, PostgreSQL) | **Diferidas**; primero la Etapa 0 (Fases C y D) y medir el VPS | Criterios de paso definidos en el informe de arquitectura |
| PM-D9 | Medir el VPS | **Sin que me des acceso:** prepararé un script de solo lectura que tú ejecutas y me pegas la salida (ver B-4) | No necesito credenciales |
| Merges | Fusionar ramas a `feature/cuadrate-simple-advanced` (sin push) | **Los hago yo** tras revisar el diff y las pruebas | Reversible y local |

---

## B. Lo que solo tú puedes decidir (marca con X)

### B-1 · Almacenamiento externo de respaldos — PM-C2, PM-C5, PM-C7 (bloquea la copia fuera del VPS)
Sin esto **no existe una copia fuera del VPS**. Es la decisión más importante pendiente.

**1.1 Proveedor del almacén de objetos** (compatible S3, con versionado y bloqueo de objetos):
- [ ] **Backblaze B2** — recomendado por costo (≈ USD 6/TB·mes) y soporte de Object Lock
- [ ] **Wasabi** — precio fijo y Object Lock; mínimo mensual de facturación
- [ ] **AWS S3** — el más completo y el más caro
- [ ] **Cloudflare R2** — sin cobro de salida de datos; revisar soporte de bloqueo de objetos
- [ ] Otro: ______________________
- [ ] Prefiero que lo decidas tú cuando tenga las cuentas → *(no puedo crear cuentas por ti)*

**1.2 Segundo proveedor para la copia 3 (distinto al primero, otra cuenta/región):**
- [ ] Sí, un segundo proveedor distinto (recomendado) · [ ] Solo uno por ahora

**1.3 Presupuesto mensual máximo para respaldos externos:**
- [ ] hasta USD 10 · [ ] hasta USD 30 (recomendado: almacenamiento + réplica continua) · [ ] hasta USD 100 · [ ] otro: ______

**1.4 Réplica continua del WAL con recuperación a un punto en el tiempo (PM-C5, RPO ≤ 5 min):**
- [ ] Sí, activarla cuando exista el almacén (recomendado) · [ ] No, solo copia diaria (RPO 24 h)

**1.5 Monitor externo de respaldos y caídas (PM-C7):**
- [ ] Crearé una cuenta gratuita (p. ej. Healthchecks.io / UptimeRobot) y te daré **solo la URL del latido** (variable `HEARTBEAT_URL`) · [ ] Prefiero otro servicio: ________

> **Seguridad:** **no me envíes claves ni contraseñas por este chat.** Las credenciales se configuran tú directamente como variables de entorno en Dokploy; a mí solo dime el proveedor y el nombre del bucket.

### B-2 · Custodia de claves — PM-C4
Sin estas claves una copia restaurada **no sirve**: `BACKUP_ENCRYPTION_KEY`, `SECRETS_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`.
- [ ] Un gestor de contraseñas/secretos (p. ej. Bitwarden, 1Password) que tú controlas, **más** una copia sellada en papel con una segunda persona de confianza
- [ ] Solo el gestor de secretos (sin segundo custodio) — **menos seguro**
- [ ] Otro: ______________________
- **Segundo custodio** (nombre y rol, sin datos sensibles): ______________________

### B-3 · Superadministrador de respaldo — PM-A15
- [ ] Designar una segunda cuenta de superadministrador (con 2FA) de la persona: ______________________ *(recomendado)*
- [ ] Por ahora solo una cuenta

### B-4 · Verificación del VPS sin darme acceso — PM-D9, PM-A14
- [ ] Ejecutaré yo un **script de solo lectura** que prepararé (CPU, memoria, disco, latencia de `fsync`, servicios, contenedores y variables de configuración **sin sus valores**) y te pegaré la salida *(recomendado)*
- [ ] Prefiero darte acceso de solo lectura al VPS
- [ ] Todavía no
- **Arrancar Docker Desktop** en esta máquina para verificar la imagen (`docker build` con `rclone`): [ ] Sí, lo arranco cuando me avises · [ ] No

### B-5 · Historial de git con una copia de base con usuario real — PM-A11
- [ ] **No habrá remoto** (el repositorio solo existe en esta máquina) → purgaré el historial con `git filter-repo` tras hacer una copia completa del repositorio; **autorizo** esta operación destructiva
- [ ] **Habrá remoto**: primero purgar y rotar la cuenta, y solo después publicar *(autorizo igual la purga)*
- [ ] Dejarlo como está por ahora
- **Cuenta a rotar:** la cuenta `demo` con rol admin que aparece en `server/devs_erp.db.bak-20261014-1048` — confirma si esa cuenta aún se usa: [ ] sí [ ] no

### B-6 · Datos que solo tú conoces (para configuración de producción) — PM-A14
Contesta sí/no, **sin escribir secretos**:
- ¿Producción ya está desplegada con clientes reales? [ ] sí [ ] no (aún en pruebas)
- ¿El envío de correos (SMTP) ya está configurado en producción? [ ] sí [ ] no
- ¿`AUTO_PURGE` (borrado automático de empresas cerradas) debe permanecer **desactivado** hasta tener copias externas probadas? [ ] sí, desactivado (recomendado) [ ] activarlo
- ¿Hay uno o más proveedores de DNS/Traefik delante del contenedor (para fijar `TRUST_PROXY=1`)? [ ] Traefik de Dokploy (1 salto) [ ] otro: ______

### B-7 · Dos decisiones contables/fiscales (solo para cuando se retomen) — PM-B6 fase 2, PM-B9
Las dejé diferidas; indícame si quieres programarlas:
- [ ] Consultaré a mi contador y te digo (anulación por contra-asiento; centavos enteros)
- [ ] No lo haré por ahora

---

## C. Qué hago yo mientras tanto (sin esperarte)
Orden de trabajo, siempre con instrucciones a **Codex**, revisión mía del diff y de las pruebas, y fusión local sin push: **PM-D2 → PM-D1 → PM-D3 → PM-D4 → PM-C8 → PM-B4 → PM-B7 (modo seguro) → PM-B5 → PM-B6 fase 1 → PM-D5/D6/D7/D8**, y el script de medición del VPS (PM-D9). Nada se despliega en producción: eso requiere tu aprobación adicional con respaldo restaurado y reversión definida.

---

## D. Respuestas del propietario (2026-10-21) y qué se hizo con cada una

| Ref. | Respuesta del propietario | Estado y siguiente paso |
|---|---|---|
| **B-1** | Almacén externo: **Google Drive** | Guía lista: [docs/RESPALDO_GOOGLE_DRIVE.md](docs/RESPALDO_GOOGLE_DRIVE.md). Claude no puede entrar a la cuenta de Google ni recibir credenciales: **tú configuras** las variables en Dokploy y haces la prueba de restauración. Limitaciones reconocidas: Drive no tiene bloqueo de objetos y **no es compatible con la réplica continua del WAL (PM-C5)**: el RPO sigue siendo diario. Mitigación propuesta: copia 3 «jalada» desde tu Mac (solo lectura). **Falta tu respuesta:** ¿tu cuenta es Google Workspace o personal?, ¿opción A (cuenta de servicio + Unidad compartida) o B (OAuth interno)? |
| **B-1** (monitor externo, presupuesto, segundo proveedor) | Sin respuesta | **Pendientes.** Sin monitor externo, las alertas dependen del correo del propio servidor (se pierden si el VPS cae). Sin segundo proveedor, la copia 3 es la de tu Mac |
| **B-2** | Custodia: **tu Mac**, sin segundo custodio | Guía lista: [docs/CUSTODIA_DE_CLAVES.md](docs/CUSTODIA_DE_CLAVES.md). **Riesgo aceptado:** un único dispositivo/custodio. Mínimos recomendados: Llavero + FileVault + una copia cifrada fuera de la Mac. Claude **no genera ni ve** las claves |
| **B-3** | Segundo superadministrador: **Gustavo Reyes** (correo corporativo indicado en el chat), con contraseña temporal | Procedimiento: [docs/SEGUNDO_SUPERADMIN.md](docs/SEGUNDO_SUPERADMIN.md). **No creo cuentas ni fijo contraseñas** (no tengo acceso a producción, y las cuentas con contraseña no las creo yo): la creas tú en el servidor y Gustavo la cambia y activa el 2FA. **Bloqueo técnico detectado:** el script de aprovisionamiento crearía una **empresa duplicada con el mismo RNC**; corrección en cola para Codex (OPS-scripts). No lo ejecutes antes de que esté fusionada |
| **B-4** | Pidió las instrucciones | [docs/VERIFICACION_VPS_Y_DOCKER.md](docs/VERIFICACION_VPS_Y_DOCKER.md). Script de solo lectura en cola para Codex; Docker Desktop lo arrancas tú y me avisas |
| **B-5** | «Puedes hacerlo si no hay peligro» | **Hecho en un clon aparte, sin tocar el original** (el peligro real estaba en sustituir la carpeta del proyecto, que rompe worktrees y deja fuera tus bases locales). Resultado y pasos para adoptarlo: [docs/PURGA_HISTORIAL_GIT.md](docs/PURGA_HISTORIAL_GIT.md). La cuenta de demostración solo existía en bases locales; verifica que no exista en producción |
| **B-6** | «Configúralas» | **Configuradas como ficha de valores recomendados:** [docs/FICHA_VARIABLES_PRODUCCION.md](docs/FICHA_VARIABLES_PRODUCCION.md) (yo no tengo acceso a Dokploy: la pegas tú). Adoptado: sin clientes reales aún (confírmalo), SMTP pendiente y obligatorio antes de abrir, `AUTO_PURGE` desactivado, `TRUST_PROXY=1`, compresión de la aplicación activa |
| **B-7** | Pendiente para luego | Anotado: anulación por contra-asiento y centavos enteros **quedan diferidos** hasta consultar al contador |

### Actualización posterior (2026-10-21)
| Ref. | Respuesta | Efecto |
|---|---|---|
| B-1 | **Cuenta de Google Workspace** | Se recomienda la **opción A** (cuenta de servicio + Unidad compartida): sin caducidad de tokens. Siguiente paso: lo haces tú y me cuentas solo el resultado de la prueba de §5 de la guía |
| B-1 | **No habrá un segundo proveedor por ahora** | Aceptado. La copia 3 es la «jalada» desde tu Mac (solo lectura). **Riesgo residual:** un único proveedor externo (Drive) sin inmutabilidad; se reevalúa antes de aceptar clientes reales |
| B-2 | **Segundo custodio: Gustavo Reyes** | Adoptado: [docs/CUSTODIA_DE_CLAVES.md](docs/CUSTODIA_DE_CLAVES.md) §5 con el procedimiento de entrega, independencia de su cuenta de superadministrador y prueba semestral |
| B-6 | **Todos los clientes actuales son de prueba** | Confirmado en [docs/FICHA_VARIABLES_PRODUCCION.md](docs/FICHA_VARIABLES_PRODUCCION.md). Es el momento adecuado para validar respaldos y restauración **antes** de aceptar datos reales |
| Pendiente | Monitor externo de respaldos y presupuesto | Siguen sin respuesta |
