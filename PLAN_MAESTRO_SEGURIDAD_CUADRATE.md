# Plan maestro de seguridad, integridad y escalabilidad de CUÁDRATE.cloud

Fecha: 2026-10-21 · Rama de trabajo del consolidado: `fix/integridad-p1-p2-p5` (sobre `feature/cuadrate-simple-advanced`).
Fuentes consolidadas: [AUDITORIA_GENERAL](AUDITORIA_GENERAL_CUADRATE.md) · [SEGURIDAD_MULTITENANT](SEGURIDAD_MULTITENANT_CUADRATE.md) · [INTEGRIDAD_FINANCIERA](INTEGRIDAD_FINANCIERA_CUADRATE.md) · [BACKUP_DISASTER_RECOVERY](BACKUP_DISASTER_RECOVERY_CUADRATE.md) · [ARQUITECTURA_ESCALABLE](ARQUITECTURA_ESCALABLE_CUADRATE.md) · [RENDIMIENTO_ESCALABILIDAD](RENDIMIENTO_ESCALABILIDAD_CUADRATE.md).

**Estado: este documento no aplica ningún cambio.** Es un plan para aprobación. Nada de lo marcado «propuesto» se implementa sin tu aprobación explícita; ningún cambio se despliega en producción sin una aprobación adicional (§9).

**Esquema de trabajo:** Claude audita, diseña y revisa; **Codex implementa** en ramas específicas; tú autorizas alcance y despliegues. Una corrección a la vez, con resumen verificable y espera de aprobación antes de continuar.

## 0. Resumen ejecutivo

- Se consolidaron **64 hallazgos** de seis informes (General 20, Multitenant 10, Integridad 13, Respaldos 12, Rendimiento 9) en **51 elementos únicos** (§1): **6 completamente implementados**, **8 implementados con seguimiento pendiente** (validación con certificados reales, índice único, fusión de la rama, programación de la conciliación, prueba de MT-9 en navegador, enlaces antiguos) y **37 pendientes**, de los cuales **23 requieren una decisión específica del propietario** (costos, cuentas, esquema, modelo contable o acceso).
- **Riesgos críticos que siguen abiertos** (§2): copia externa de respaldos que no funciona en el contenedor y que, al fallar, llena el disco (PM-C1); servidor y datos en un único VPS sin réplica ni restauración demostrada (PM-C2/C3); defectos de índices y de sesión que no escalan (PM-D1 a D4); concurrencia del envío e-CF (PM-B3); pérdida de rastro al anular (PM-B6).
- **Lo más urgente, en orden:** PM-C1 (evita llenar el disco), PM-C2 (tener de verdad una copia fuera del VPS), PM-D1/D2/D3 (índices e inventario, con ganancia medida), PM-A1 (validar el receptor e-CF con certificados reales de la DGII), PM-C3 (ensayo de restauración).
- **Lo que no puede afirmarse:** no está demostrado que CUÁDRATE sea seguro ni a prueba de fallos. Este plan busca reducir riesgos de forma medible y mantener una estrategia continua de protección (Fase F).

## 1. Consolidación y eliminación de duplicidades

Mismo problema reportado en varios informes → **un solo elemento** del plan.

| Elemento del plan | Hallazgos que unifica (informe: id) | Estado |
|---|---|---|
| **PM-A1** Receptor e-CF estricto | General (M-… receptor), Multitenant: MT-1 | Implementado; **falta validar con certificados reales** |
| **PM-A2** Respaldos solo para superadministrador | Multitenant: MT-3 | Implementado |
| **PM-A3** RNC único | Multitenant: MT-2 | Implementado en aplicación; **índice único pendiente** |
| **PM-A4** Rutas y permisos (registro cerrado, guardia SQL, 404) | General: M-2; Multitenant: MT-4, MT-7, MT-8 | Implementado |
| **PM-A5** Auditoría y avisos del superadministrador | Multitenant: MT-5 | Implementado (segundo superadministrador es tarea operativa) |
| **PM-A6** Enlaces públicos | Multitenant: MT-6 | Implementado (los enlaces antiguos no caducan) |
| **PM-A7** Caché de cliente y SMTP anti-rebinding | Multitenant: MT-9, MT-10 | Implementado (MT-9 sin probar en navegador) |
| **PM-A8** Secretos en registros de correo | General: A-4 | Implementado |
| **PM-A9** `compression` | General: A-5 (parte) | Implementado |
| **PM-A10** Reemplazo de `node-forge`; `react-router-dom`, `xml-crypto`, `xmldom`, `nodemailer`… | General: A-5 (parte), B-4 | **Pendiente** |
| **PM-A11** Historial de git con una copia de base con usuario real | General: B-1 | **Pendiente (destructivo)** |
| **PM-A12** Sesión en `localStorage` (cookie HttpOnly) | General: M-5 | **Pendiente** |
| **PM-A13** Higiene de repositorio y cabeceras | General: B-2, B-3, B-5 | **Pendiente** |
| **PM-A14** Lista de verificación de configuración de producción | General: M-4 (TRUST_PROXY), B-3; Rendimiento: PF-8 | **Pendiente (sin acceso al VPS)** |
| **PM-B1** Sobrepago por asignaciones repetidas | Integridad: IF-1 | Implementado y fusionado (local) |
| **PM-B2** Reembolsos con tope y recálculo | Integridad: IF-2 | Implementado y fusionado (local) |
| **PM-B3** Envío e-CF simultáneo y sin tiempo límite | Integridad: IF-4; General: M-7 | **Pendiente (fiscal)** |
| **PM-B4** Recurrentes atómicas y recordatorios con reserva | Integridad: IF-6, IF-7; General: M-6 (parte) | Implementado (merge local) |
| **PM-B5** Idempotencia de creación | Integridad: IF-3 | Implementado (merge local; migración 2) |
| **PM-B6** Bitácora de auditoría y anulación sin pérdida de rastro | Integridad: IF-5, IF-8; General: M-8 | Fase 1 implementada (merge local; migración 3); fase 2 pendiente (contable) |
| **PM-B7** Unicidad de numeración y restricciones | General: A-3; Integridad: §4, IF-9 | Implementado en modo seguro (merge local) |
| **PM-B8** Conciliación periódica y ampliada | General: A-2 (parte), reconcile; Integridad: P5 | Implementada la herramienta; **programarla pendiente** |
| **PM-B9** Importes en punto flotante (centavos enteros) | General: A-2 | **Pendiente (muy alto riesgo)** |
| **PM-B10** Menores de integridad | Integridad: IF-11, IF-12, IF-13 | **Pendiente** |
| **PM-B11** Gasto menor anulado deja `paid` desactualizado | Integridad (hallazgo de la conciliación) | Implementado |
| **PM-C1** Envío externo que falla llena el disco; falta `rclone` en la imagen | Backup: BD-1; General: C-1 (parte) | Implementado y fusionado (local); imagen construida y verificada el 2026-10-21 (usuario `node`, `rclone` 1.60.1, migraciones 1–4 al arrancar, `/api/health` ok) |
| **PM-C2** Almacenamiento externo, 3-2-1, credenciales y protección contra borrado | Backup: BD-2, BD-5, BD-12; General: C-1 | **Pendiente (decisión de propietario)** |
| **PM-C3** Restauración demostrada: ensayo mensual y bitácora | Backup: BD-4 | **Pendiente** |
| **PM-C4** Custodia y versionado de claves | Backup: BD-4 (claves) | **Pendiente (decisión de propietario)** |
| **PM-C5** Réplica continua del WAL y punto en el tiempo | Backup: BD-3 | **Pendiente (costo)** |
| **PM-C6** Respaldo en línea no bloqueante y cifrado en flujo | Backup: BD-6; General: A-1 (parte) | Implementado (merge local; junto con PM-D7) |
| **PM-C7** Monitoreo externo de respaldos | Backup: BD-7 | **Pendiente** |
| **PM-C8** Respaldo previo al despliegue y migraciones versionadas | Backup: BD-10; General: M-1; Rendimiento: PF-5 | **Implementado y fusionado** (`PRAGMA user_version`, respaldo previo verificado, migraciones atómicas, `scripts/pre-deploy-backup.mjs`; el esquema legado no se reescribió) |
| **PM-C9** Recuperación individual por empresa | Backup: BD-9; Arquitectura | **Pendiente (diseño)** |
| **PM-C10** Imágenes y logos fuera de la base | Backup: BD-8; Rendimiento: O11 | **Pendiente (migración de datos)** |
| **PM-C11** Respaldo externo obligatorio al arrancar en producción | General: C-1 (parte) | Implementado |
| **PM-D1** Índices de `items`/`contacts`/`journal_lines`/claves foráneas | Rendimiento: PF-1, PF-3 | **Implementado y fusionado** (25 índices no únicos, idempotentes; recorridos completos de tablas grandes 44 → 7 en una base existente; escritura +4 %; contactos 0,80 → 0,29 ms) |
| **PM-D2** Consultas de inventario con `company_id` | Rendimiento: PF-2 | **Implementado y fusionado** (recálculo de existencia 0,84 → 0,04 ms con 1 M de movimientos; plan con índice verificado) |
| **PM-D3** Sesión con renovación espaciada (la caché de permisos se descartó por riesgo de revocación tardía) | General: M-3; Rendimiento: PF-4 | **Implementado y fusionado** (100 peticiones: 100 → 0 escrituras de sesión; `/auth/me` 9 → 8 sentencias) |
| **PM-D4** Telemetría y límite de peticiones configurable | Rendimiento: O10, O7, PF-8; General: M-4 | **Implementado y fusionado** (`GET /api/platform/metrics`; límites `API_LIMIT_PER_MINUTE`/`AUTH_LIMIT_PER_MINUTE`; sobrecarga ≈ 1 %) |
| **PM-D5** Arranque ligero (sin recorrer todas las empresas) | Rendimiento: PF-5; General: M-1 | Implementado (merge local; migración 4) |
| **PM-D6** Paginación por defecto y reportes en flujo | Rendimiento: PF-6; General: A-1 (parte) | Implementado (merge local; reportes completos sin truncar) |
| **PM-D7** Reportes/exportaciones/respaldo en hilos de trabajo | Rendimiento: O5; General: A-1, M-6 | Respaldo implementado (merge local); reportes: solo medidos, seguimiento pendiente |
| **PM-D8** Ajustes de SQLite y compresión en Traefik | Rendimiento: O8, O9 | SQLite implementado (merge local); Traefik: guía en docs/GUIA_TRAEFIK_DOKPLOY.md |
| **PM-D9** Medir el VPS y ejecutar pruebas de carga | Rendimiento: §1, §5 | **Pendiente (requiere acceso)** |
| **PM-E1** Etapa 1: contexto por empresa y registro | Arquitectura: etapa 1 | **Pendiente (esquema)** |
| **PM-E2** Etapa 2: archivos por empresa en un servidor | Arquitectura: etapa 2 | **Pendiente (migración de datos)** |
| **PM-E3** Etapa 3: varios servidores | Arquitectura: etapa 3 | **Pendiente** |
| **PM-E4** Evaluación de PostgreSQL | Arquitectura: §8 | Decisión futura |
| **PM-F1** Monitoreo y mantenimiento continuo | Todos | **Pendiente** |

**Implementados previamente y ya revisados** (sin elemento nuevo): rediseño del carrito del POS con tope de stock, modo oscuro y B01 con RNC (`8a6b84f`); conciliación de totales (`5917ac1`).

### 1.1 Ledger de lo ya aplicado (para trazabilidad)
- **Fusionado en `feature/cuadrate-simple-advanced`:** `8a6b84f`, `f332677` (PM-C11, PM-A8, PM-A9), `5917ac1`, `1adfb56` (PM-B11), `a5e0e55` (PM-A1, PM-A2), `99a92fe` (PM-A3, PM-A4/MT-8), `9acb0d5` (PM-A4, PM-A5, PM-A6, PM-A7).
- **En la rama `fix/integridad-p1-p2-p5`, sin fusionar:** `edfd90e` (PM-B1, PM-B2), `02ec1a9` (PM-B8 herramienta) y los informes `BACKUP`, `ARQUITECTURA`, `RENDIMIENTO` y este plan. **Pide tu aprobación de fusión (§10).**
- Suite del servidor en la rama: **141 pruebas, todas verdes, 0 `todo`**.

## 2. Riesgos críticos (abiertos)

> **Actualización 2026-10-21:** R1 (PM-C1) tiene corrección implementada y revisada en `fix/pm-c1-respaldos`, pendiente de fusión y de construir la imagen con `docker build` (el demonio de Docker no estaba disponible).

| # | Riesgo | Por qué es crítico | Elemento |
|---|---|---|---|
| R1 | La imagen **no tiene `rclone`**; con el envío externo configurado cada respaldo falla y se acumula una copia local por intento (reproducido) hasta llenar el disco | Caída de toda la plataforma y respaldos inexistentes a la vez | PM-C1 |
| R2 | Todo (base, copias, aplicación) en **un VPS**; las copias externas no están demostradas; RPO hasta 24 h; ninguna restauración demostrada | Pérdida irreversible de datos fiscales de todas las empresas | PM-C2, C3, C5 |
| R3 | Índices ausentes (`items`/`contacts`/`journal_lines`) e inventario sin `company_id`: costos de decenas de ms por consulta a escala, en un solo hilo | Colapso de rendimiento a partir de cientos de empresas | PM-D1, D2 |
| R4 | Una escritura de sesión por cada petición | Satura el disco de un VPS antes que el CPU (estimado) | PM-D3 |
| R5 | Envío simultáneo del mismo e-CF a la DGII | Duplicidad fiscal | PM-B3 |
| R6 | Anular/editar borra movimientos y asientos; sin bitácora por empresa | Imposibilidad de reconstruir y de auditar | PM-B6 |
| R7 | Un reintento duplica facturas y consume NCF | Pérdida de números fiscales | PM-B5 |
| R8 | Historial de git con una copia de base con un usuario real; sin remoto hoy | Exposición si algún día se publica | PM-A11 |
| R9 | `node-forge` con vulnerabilidad alta sin parche, usado en la firma fiscal | Integridad de firmas | PM-A10 |
| R10 | Receptor e-CF sin validar con certificados reales | Puede rechazar emisores legítimos o dejar el receptor deshabilitado | PM-A1 |

## 3. Dependencias entre cambios

```
PM-C1 ──▶ PM-C2 ──▶ PM-C3 ──▶ PM-C5 ──▶ (PM-C9 / PM-E2)
              │         └────▶ PM-C7
              └─────▶ PM-C4  (la custodia de claves precede a cualquier restauración real)
PM-D2 ─┐
PM-D1 ─┼─▶ PM-D4 ──▶ PM-D9 (medir en entorno aislado) ──▶ PM-D5/D6/D7 ──▶ PM-E1 ──▶ PM-E2 ──▶ PM-E3 ──▶ (PM-E4)
PM-D3 ─┘                                                          ▲
PM-C8 (migraciones versionadas + respaldo previo) ────────────────┘ (prerrequisito de toda migración por empresa)
PM-B3 requiere revisión fiscal; PM-B5, PM-B7, PM-B6 requieren esquema y, para B7, revisar duplicados reales (PM-C3 aporta un respaldo restaurado)
PM-A3 (índice único del RNC) requiere una consulta de duplicados sobre un respaldo real restaurado (PM-C3)
PM-A1 (certificados reales) es independiente; PM-A11 requiere copia de seguridad del repositorio y no debe hacerse antes de decidir si habrá remoto
PM-B9 (centavos) no debe iniciarse antes de PM-B8 programado y PM-B6 (para detectar y trazar cualquier diferencia)
```

**Camino crítico recomendado:** PM-C1 → PM-C2 → PM-C3 → PM-D2 → PM-D1 → PM-D3 → PM-D4 → PM-D9 → PM-C8 → PM-B3.

## 4. Fases y matriz de corrección

Convenciones. **Esfuerzo** (trabajo de Codex + revisión): S ≤ 0,5 día · M 1–3 días · L 4–10 días · XL > 10 días. **Severidad:** C crítica · A alta · M media · B baja. Evidencia = informe y referencia. «**Aprob.**» indica si necesita tu decisión específica más allá de este plan. **Reversión:** cómo deshacerlo.

### FASE A — Riesgos críticos de seguridad

| ID | Hallazgo | Evidencia | Sev. | Impacto | Solución | Esf. | Dependencias | Pruebas | Riesgo impl. | Reversión | Aprob. |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PM-A1 | Receptor e-CF estricto: sin validar con certificados reales | MT-1; `ecf-receiver.js`; el RNC se lee de `serialNumber`/`RNC=` | A | Rechazo de emisores legítimos o receptor 503 | Probar con certificados del ambiente de certificación DGII; ajustar la lectura del RNC; montar CA en `ECF_TRUSTED_CA_PEM_DIR`; revisar la aprobación comercial (firma del comprador) | M | Acceso a certificados de prueba DGII | Pruebas con CA de prueba (existen) + certificados reales de certificación; ACECF real | Medio | Revertir el commit `a5e0e55`; modo laxo solo en desarrollo | **Sí** (certificados/CA) |
| PM-A3b | Índice único del RNC | MT-2 §«pendiente» | M | Duplicados a nivel de datos | `CREATE UNIQUE INDEX` parcial sobre el RNC normalizado tras resolver duplicados | S | PM-C3 (respaldo restaurado para la consulta) | Consulta de duplicados + prueba de rechazo | Medio (datos existentes) | `DROP INDEX` | **Sí** (esquema) |
| PM-A10 | `node-forge` (alta, sin parche), `react-router-dom`, `xml-crypto`, `@xmldom/xmldom`, `nodemailer`, `xpath` desactualizados | General A-5, B-4; `npm audit` | A/M | Integridad de firma e-CF | Reemplazar `node-forge` por `node:crypto`/`@peculiar/x509`; actualizar el resto con pruebas | L (forge), S (resto) | Revisión fiscal de la firma; ambiente de certificación DGII | Pruebas e-CF existentes + firma contra certificación; `npm audit` | Alto (firma fiscal) | Revertir el commit; lock anterior | **Sí** (forge) |
| PM-A11 | Copia de base con usuario real en el historial de git | General B-1; `git ls-files` | M | Exposición si se publica | `git filter-repo` para purgar y rotar la cuenta; **solo tras copia de seguridad completa del repositorio** | S | Decidir si habrá remoto | Verificar con `git log --all --`; clon nuevo sin el archivo | Alto (reescribe el historial) | Restaurar el repositorio desde la copia previa | **Sí** (destructivo) |
| PM-A12 | Token de sesión en `localStorage` | General M-5; `client/src/lib/api.ts` | M | XSS roba sesión | Cookie `HttpOnly; Secure; SameSite=Lax` + protección CSRF | L | Revisión de CSP | Pruebas de sesión, CSRF, flujo completo en navegador | Medio-alto (modelo de autenticación) | Bandera para volver al esquema actual | **Sí** |
| PM-A13 | Higiene: `.gitignore` sin `*.sqlite`, 409 de registro enumera correos, HSTS/CSP | General B-2, B-3, B-5 | B | Exposición menor | Añadir `*.sqlite*`; respuesta uniforme de registro; verificar HSTS en Traefik | S | Acceso al VPS (HSTS) | Pruebas de registro/seguridad | Bajo | Revertir el commit | No |
| PM-A14 | Verificar configuración real de producción (`TRUST_PROXY`, SMTP, `PLATFORM_ADMIN_EMAILS`, `ECF_TRUSTED_CA_PEM_DIR`, `DISABLE_COMPRESSION`, `AUTO_PURGE`) | General M-4, B-3; no verificado | M | Límites de tasa mal aplicados, tokens en logs, receptor sin CA | Lista de verificación de solo lectura en el VPS | S | Acceso de solo lectura | Revisión documentada | Bajo | n/a | **Sí** (acceso) |
| PM-A15 | Segundo superadministrador de respaldo y rotación de credenciales | MT-5 | M | Punto único de fallo | Procedimiento operativo | S | — | Simulacro de acceso | Bajo | n/a | **Sí** |

*(PM-A2, A4 a A9 y A3 ya están implementados; ver §1.1.)*

### FASE B — Integridad financiera y protección de datos

| ID | Hallazgo | Evidencia | Sev. | Impacto | Solución | Esf. | Dependencias | Pruebas | Riesgo impl. | Reversión | Aprob. |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PM-B1/B2 | Sobrepago y reembolsos sin tope (implementado) | IF-1/IF-2; E1/E2 | A | Saldos erróneos y salida de dinero | **Ya implementado** (`edfd90e`) | — | Fusión (§10) | `payments-integrity.test.js`; E1/E2 = 400 | Bajo | Revertir el commit | Fusión |
| PM-B3 | Envío e-CF simultáneo; sin tiempo límite; sin reconsulta por `trackId` | IF-4; `ecf.js:403-418`; E4 | A | Duplicidad fiscal | Reclamo atómico (`signed`→`sending`), `AbortSignal.timeout`, recuperación de estados colgados, reconsulta antes de reenviar | M | Revisión fiscal; ambiente de certificación DGII (comportamiento ante e-NCF repetido) | Doble envío simultáneo, caída tras aceptar, reintento | Medio-alto | Revertir el commit; los estados `sending` se normalizan a `signed` | **Sí** (fiscal) |
| PM-B4 | Recurrentes no atómicas; recordatorios con verificación a través de `await` | IF-6, IF-7; E5 | M | Documentos y correos duplicados | Una transacción para generar + avanzar fecha; reservar el evento antes de enviar | S–M | — | Fallo forzado en la mitad; recordatorio manual concurrente | Bajo | Revertir el commit | No (índice único opcional: sí) |
| PM-B5 | Sin idempotencia en creaciones | IF-3; E3 | A | NCF consumidos por reintentos | `Idempotency-Key` (tabla + middleware + cliente que la genera) | L | PM-C8 (esquema versionado) | Mismo POST dos veces; llave con cuerpo distinto → 409 | Medio | Bandera del servidor; `DROP TABLE` de llaves | **Sí** (esquema + cliente) |
| PM-B6 | Mayor derivado: anular/editar destruye movimientos y asientos; sin bitácora por empresa | IF-5, IF-8; E6; M-8 | A | No reconstruible ni auditable | **Fase 1:** `audit_log` solo-inserción con cadena de hashes, escrita en la misma transacción. **Fase 2:** anulación con contra-asiento y contra-movimiento (cambia el modelo contable) | L (fase 1), XL (fase 2) | PM-C8; revisión contable para la fase 2 | Inmutabilidad (UPDATE/DELETE), cadena de hashes, reconstrucción de un documento anulado | Medio (1) / **Alto (2)** | Bandera; `DROP TABLE audit_log` (fase 1) | **Sí** (esquema; fase 2 contable) |
| PM-B7 | Sin unicidad de numeración ni restricciones de importes | A-3; IF §4 | A | Duplicados fiscales posibles | Índices únicos `(company_id, doc_type, number)`, pagos y compras; `CHECK` de importes no negativos; `UPDATE … RETURNING` para numeración | M | Consulta de duplicados en un respaldo real (PM-C3) | Inserción duplicada rechazada; numeración concurrente (dos procesos) | Medio | `DROP INDEX` | **Sí** (esquema) |
| PM-B8 | Conciliación sin ejecución periódica ni alerta | `reconcile.js`; reconciliación | M | Defectos silenciosos | Programar el script (fuera del proceso web), alerta por hallazgos, ejecución tras cada despliegue | S | PM-C7 (monitoreo) | Prueba de hallazgo y de alerta | Bajo | Desprogramar | No |
| PM-B9 | Importes en `REAL` (punto flotante) | A-2 | M | Errores de centavos acumulados | Migrar a enteros en centavos por etapas, con doble verificación | XL | PM-B6, PM-B8 | Fuzz de sumas, reconciliación completa antes/después | **Muy alto** | Restaurar el respaldo previo (por empresa en Etapa 2 es barato) | **Sí** (migración de datos) |
| PM-B10 | Menores: `Date.now()` como referencia; `reconcile` sin control de período; `tx()` no async-safe | IF-11/12/13 | B | Riesgo bajo | Correcciones puntuales | S | — | Pruebas dirigidas | Bajo | Revertir | No |

### FASE C — Respaldos y recuperación

| ID | Hallazgo | Evidencia | Sev. | Impacto | Solución | Esf. | Dependencias | Pruebas | Riesgo impl. | Reversión | Aprob. |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **PM-C1** | `rclone` ausente en la imagen; el fallo del envío acumula copias locales | BD-1; experimento (4 intentos → 4 copias, 0 correctas) | **C** | Disco lleno → caída total | Instalar `rclone`; estado «copia local correcta + envío pendiente» con reintentos y tope de espacio; incluir las copias con error en la retención | S–M | — | V2 (falla del destino): 1 copia por día, alerta, sin acumulación | Bajo-medio | Revertir el commit; imagen anterior | No |
| PM-C2 | Todo en un VPS; credencial de subida puede borrar; sin versionado/inmutabilidad | BD-2, BD-5, BD-12 | **C** | Pérdida irreversible | Proveedor de objetos con versionado y Object Lock; credencial solo-escritura; copia 3 jalada por otro servidor/proveedor | M | Decisión de proveedor, cuentas y costo | V10 (borrado rechazado), restauración desde cada copia | Bajo | Desactivar el destino (la copia local sigue) | **Sí** (cuentas, costo) |
| PM-C3 | Restauración nunca demostrada; sin bitácora | BD-4 | **C** | Falsa confianza | Ensayo automatizado V1 (descargar→descifrar→restaurar→arrancar la app→`reconcile`→humo) mensual con bitácora | M | PM-C2 | V1, V3 (copia corrupta), V4 (clave perdida) | Bajo | n/a | Cuenta/ambiente de prueba |
| PM-C4 | Custodia de claves (`BACKUP_ENCRYPTION_KEY`, `SECRETS_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`) | BD-4 | A | Datos irrecuperables | Inventario cifrado fuera del VPS, segundo custodio, versión de clave en el formato de respaldo | S–M | — | V4 | Bajo | n/a | **Sí** (custodios) |
| PM-C5 | RPO de 24 h | BD-3 | A | Pérdida de un día fiscal | Réplica continua del WAL con recuperación a punto en el tiempo | M | PM-C2 | V5 | Medio | Desactivar la réplica | **Sí** (costo/infraestructura) |
| PM-C6 | Respaldo bloquea el hilo y carga todo en memoria | BD-6; 448 ms/235 MB | M | Bloqueo creciente | API de respaldo en línea de `node:sqlite` o hilo de trabajo; cifrado/envío en flujo | M | — | Respaldo bajo carga (pausa < 200 ms) | Medio | Revertir | No |
| PM-C7 | Monitoreo atado al proceso que protege | BD-7 | M | Nadie avisa si el VPS cae | Latido externo obligatorio + verificación de antigüedad del último objeto en el almacén | S | PM-C2 | V9 | Bajo | Desactivar | **Sí** (cuenta del monitor) |
| PM-C8 | Despliegues sin respaldo previo ni migraciones versionadas | BD-10; M-1; PF-5 | A | Daño por un despliegue fallido | `PRAGMA user_version` + migraciones numeradas, patrón expandir/contraer, instantánea verificada previa a cada despliegue | M–L | PM-C3 | V8 (migración fallida simulada) | Medio | Restaurar la instantánea previa | **Sí** (esquema) |
| PM-C9 | Sin recuperación individual por empresa | BD-9 | A | Operación riesgosa | Herramienta de extracción/reimportación con remapeo (corto plazo); archivos por empresa (PM-E2) lo vuelve trivial | L | PM-C3; decisión de arquitectura | V6 | Medio | n/a | **Sí** (diseño) |
| PM-C10 | Imágenes y logos dentro de la base | BD-8; O11 | M | Bases y copias grandes | Mover a almacenamiento de objetos por empresa | L | PM-C2, PM-C6 | Migración con verificación y reversión | Medio | Restaurar desde la base (se conserva hasta verificar) | **Sí** (migración) |

*(PM-C11 ya implementado.)*

### FASE D — Rendimiento

| ID | Hallazgo | Evidencia | Sev. | Impacto | Solución | Esf. | Dependencias | Pruebas | Riesgo impl. | Reversión | Aprob. |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **PM-D2** | Inventario sin `company_id` recorre toda la tabla | PF-2; `lib.js:145,172`; 46 ms vs 1,5 ms a 1 M | A | Lentitud creciente en cada línea de factura | `AND company_id=?` | S | — | Pruebas de inventario existentes + prueba de plan (`EXPLAIN`) | Bajo | Revertir el commit | No |
| **PM-D1** | `items`/`contacts` sin índices; `journal_lines(entry_id)` y 118 claves foráneas sin índice | PF-1, PF-3; 27–29 ms vs 1–3 ms; 70 ms vs 2 ms | A | Lentitud creciente en pantallas diarias y en `post()` | Índices aditivos priorizados por consulta real, medidos antes/después | S–M | Medición previa | Prueba de plan; benchmark sintético; suite completa | Bajo | `DROP INDEX` | **Sí** (esquema) |
| **PM-D3** | Escritura de sesión por petición y 9 sentencias de autenticación | PF-4; `auth.js:362-376` | A | Satura el disco (estimado) | Renovación ≥ 5 min; permisos/perfil en memoria con invalidación | S–M | — | Revocación inmediata de rol/perfil/usuario (existen), prueba de renovación | Bajo-medio | Revertir | No |
| PM-D4 | Sin telemetría; límite de peticiones fijo | PF-8; O10/O7 | M | No se puede medir ni probar | Histogramas por ruta, retraso del bucle, consultas > 50 ms, límite configurable (solo prueba) | M | — | Pruebas de límite y de métricas | Bajo | Desactivar | No |
| PM-D5 | Arranque recorre todas las empresas (0,75 s a 300; 2,7 s a 700) | PF-5 | M | Indisponibilidad creciente en cada reinicio | Tareas por empresa solo al alta o migración; escuchar antes | M | PM-C8 | Aprovisionamiento; reinicio con 1.000 empresas | Medio | Revertir | No |
| PM-D6 | Listados y reportes sin paginación por defecto | PF-6 | M | Respuestas de MB | Paginar por defecto con tope duro; reportes en flujo | M | Pruebas de cliente | Contratos de listados; carga | Medio (contrato) | Revertir | No (cuidar el cliente) |
| PM-D7 | Procesos bloqueantes en el hilo único | PF-6, PF-9 | M | «Vecino ruidoso» | `worker_threads` para reportes/exportaciones/respaldo | M | PM-D4 | Reportes pesados durante carga | Medio | Revertir | No |
| PM-D8 | Compresión/estáticos en la aplicación | O8, O9 | B | CPU | `DISABLE_COMPRESSION=1` con Traefik; `busy_timeout`, `wal_autocheckpoint`; **mantener `synchronous=FULL`** | S | Acceso al VPS | Pruebas de carga | Bajo | Variable anterior | Configuración |
| PM-D9 | VPS sin medir; sin pruebas de carga | PF §1, §5 | A | Estimaciones sin respaldo | Medir el VPS (solo lectura) y ejecutar las pruebas de §5 en un entorno aislado equivalente | M | PM-D4; acceso | Escenarios del informe | Bajo | n/a | **Sí** (acceso/entorno) |

### FASE E — Escalabilidad multiempresa

| ID | Hallazgo | Evidencia | Sev. | Impacto | Solución | Esf. | Dependencias | Pruebas | Riesgo impl. | Reversión | Aprob. |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PM-E1 | Conexión global y registro de empresas en la misma base | Arquitectura §2/§4 | M | Impide repartir | Contexto por solicitud (asíncrono) + registro de empresas + índices globales de enlaces y RNC, aún con la base única | L | PM-C8, PM-D1–D3 | Suites `tenant-adversarial`/`sweep` sobre el contexto; sin diferencias de conciliación | Medio | Bandera (vuelve a la conexión única) | **Sí** (esquema) |
| PM-E2 | Una base compartida con un escritor | Arquitectura B1/C | A (a escala) | Techo de crecimiento y recuperación por empresa | Archivos por empresa en un servidor; migración empresa por empresa con verificación y la base compartida intacta | XL | PM-E1, PM-C3, PM-C5 | Restauración individual, migración masiva de esquema con reversión | Alto | La empresa vuelve a la base compartida (que se conservó) | **Sí** (migración) |
| PM-E3 | Un solo servidor | Arquitectura etapa 3 | A (≥ 1.000–5.000) | Techo de CPU/memoria | Enrutamiento por empresa, herramienta de movimiento, servidores dedicados | XL | PM-E2 | Simulacro de pérdida de un shard | Alto | Volver a un servidor | **Sí** (costo) |
| PM-E4 | ¿PostgreSQL? | Arquitectura §8 | — | — | Evaluar solo si se cumple un criterio de §8 | — | PM-D9 | — | — | — | **Sí** |

### FASE F — Monitoreo y mantenimiento continuo

| ID | Qué | Frecuencia | Responsable | Evidencia |
|---|---|---|---|---|
| PM-F1a | Suites en integración continua: `tenant-adversarial`, `tenant-sweep`, `tenant-sql-guard`, `permissions-registry`, `platform-audit-coverage`, integridad de pagos, suite completa | En cada cambio | Claude revisa; Codex mantiene | Resultado verde registrado |
| PM-F1b | Conciliación `reconcile.js` sobre una copia restaurada | Diaria (copia) y tras cada despliegue | Automático | 0 hallazgos o alerta |
| PM-F1c | Ensayo de restauración completo (V1) | Mensual; simulacro de pérdida del VPS trimestral; pérdida de clave anual | Operador + Claude revisa | Bitácora en `docs/bitacora-respaldos/` |
| PM-F1d | Monitor externo (latido y antigüedad del último respaldo) | Continuo | Automático | Alertas verificadas (V9) |
| PM-F1e | Telemetría: p95 por ruta, retraso del bucle, consultas lentas, tamaño del WAL | Continuo; revisión semanal | Automático | Tablero |
| PM-F1f | `npm audit`, dependencias y parches del SO/Dokploy | Semanal / mensual | Operador | Informe |
| PM-F1g | Revisión de credenciales, accesos y rotación; revisión de la lista de SQL «pendiente de clasificar» (162 entradas) | Semestral / trimestral | Propietario + Claude | Acta |
| PM-F1h | Pruebas de carga de regresión en entorno aislado | Antes de cada hito de 500 empresas | Codex ejecuta; Claude revisa | Informe comparado con la línea base |
| PM-F1i | Revisión del modelo de amenazas tras cada cambio de arquitectura | Por hito | Claude | Informe |

## 5. Modificaciones que requieren migración de datos o de esquema

| Elemento | Tipo | Detalle | Reversible |
|---|---|---|---|
| PM-D1 | Esquema aditivo | Índices (`CREATE INDEX IF NOT EXISTS`) | Sí (`DROP INDEX`) |
| PM-A3b, PM-B7 | Esquema + datos | Índices únicos, `CHECK`; **fallan si ya hay duplicados** y exigen resolver los datos primero | Índices sí; la limpieza de duplicados no |
| PM-B5 | Esquema | Tabla de llaves de idempotencia | Sí |
| PM-B6 | Esquema | `audit_log` (fase 1); en la fase 2 cambia el modelo de anulación y la regeneración de asientos | Fase 1 sí; fase 2 **no sin restauración** |
| PM-C8 | Esquema | `PRAGMA user_version` y migraciones numeradas | Sí |
| PM-B9 | **Datos** | Columnas de importe de decimales a enteros en decenas de tablas | **Solo con respaldo restaurable** |
| PM-C10 | **Datos** | Imágenes y logos de la base a almacenamiento de objetos | Sí mientras se conserve la copia en la base |
| PM-E1 | Esquema | Registro de empresas, índices globales | Sí |
| PM-E2/E3 | **Datos** | Una base por empresa; movimiento entre servidores | Sí si la fuente se conserva |

## 6. Pruebas automatizadas obligatorias

**Para cada cambio:** (1) prueba de regresión que falle contra el código original y pase con el arreglo (se verifica activamente); (2) suite completa verde y sin `todo`; (3) `npm --prefix client run build` si se toca el cliente; (4) **aislamiento multiempresa**: `tenant-adversarial`, `tenant-sweep`, `tenant-isolation` y `tenant-sql-guard`; (5) **integridad financiera**: `payments-integrity`, `reconcile`, `void-minor-expense`, `returns`, `pos*` y la conciliación sobre los datos de prueba; (6) **permisos y sesiones**: `permissions`, `permissions-registry`, `security`, `team`; (7) cuando el cambio toque inventario: pruebas de existencia negativa y de movimientos.

**Adicionales por fase:** Fase A: pruebas de certificados con CA de prueba y, aparte, con certificados de certificación DGII; Fase B: concurrencia con `Promise.all` y fallos forzados por `TRIGGER` en cada sentencia de las transacciones críticas; Fase C: V1–V10 del informe de respaldos; Fase D: medición antes/después con el mismo conjunto sintético y comprobación de planes con `EXPLAIN QUERY PLAN`; Fase E: pruebas de contexto (la base abierta siempre coincide con la sesión) y migración empresa a empresa con comparación de conteos y sumas por tabla.

## 7. Criterios de aceptación (por elemento y generales)

**Generales (todos deben cumplirse para aprobar técnicamente un cambio):** el diff solo toca el alcance autorizado; sin cambios de apariencia, animaciones ni transiciones salvo autorización; pruebas del punto y suite completa en verde; sin `todo` nuevos; no se altera la lógica fiscal salvo revisión específica; documentación y método de reversión actualizados; informe del implementador con archivos, totales de pruebas y lo que no pudo verificar.

**Por elemento (ejemplos medibles):** PM-C1: tras 24 intentos con el destino caído quedan ≤ 1 copia local y hay alerta. PM-D2/D1: las consultas objetivo usan índice (`EXPLAIN`) y la medición sintética mejora ≥ 10× sin degradar escrituras > 10 %. PM-D3: confirmaciones a disco por petición ≤ 1 por cada 5 minutos de actividad del usuario; la revocación sigue siendo inmediata. PM-B3: dos envíos simultáneos producen un solo envío. PM-B5: el mismo `Idempotency-Key` produce un solo documento. PM-C3: un ensayo completo mensual con bitácora, RTO medido ≤ objetivo del nivel contratado.

## 8. Operaciones que pueden provocar pérdida irreversible de datos

| Operación | Elemento | Por qué | Salvaguarda obligatoria |
|---|---|---|---|
| Purgar el historial de git | PM-A11 | Reescribe el historial | Copia completa del repositorio verificada y autorización específica |
| Migración de importes a centavos | PM-B9 | Cambia el tipo de decenas de columnas | Respaldo restaurado y verificado en aislamiento; ejecución por empresa; comparación de sumas |
| Anulación por contra-asiento (fase 2 de PM-B6) | PM-B6 | Cambia cómo se conserva el historial contable | Revisión contable; piloto en empresas de prueba; instantánea previa |
| Limpiar duplicados de numeración | PM-B7, PM-A3b | Decisión contable sobre qué registro conservar | Exportar los registros afectados antes; decisión escrita del responsable |
| Migrar empresa a su archivo / entre servidores | PM-E2/E3 | Un error de copia deja datos incompletos | La fuente se conserva intacta y en solo lectura hasta verificar; no se borra antes del periodo de verificación |
| Mover imágenes fuera de la base | PM-C10 | Pérdida si la copia falla | Verificar cada objeto (hash) antes de retirar el original |
| Eliminar copias locales de respaldo (retención) | PM-C1 | La retención podría borrar la única copia íntegra | Nunca borrar la última íntegra (ya implementado) y verificar la copia externa antes de limpiar |
| Purgas automáticas de empresas cerradas (`AUTO_PURGE`) | General | Irreversible por diseño legal | Mantener desactivada hasta tener copias externas probadas y consentimiento |
| Restaurar sobre la base viva | PM-C3 | Sobrescribe datos | Nunca sobre la viva: a archivo nuevo, verificar y sustituir con la aplicación detenida y la dañada conservada |

## 9. Procedimientos de despliegue y reversión

**Antes de tocar producción (todas las condiciones, sin excepción):**
1. **Respaldo reciente verificado:** instantánea consistente tomada con la API de SQLite, con suma de verificación SHA-256, `integrity_check` correcto y copia en el almacén externo.
2. **Restaurable en aislamiento:** demostrar el ensayo V1 con **esa** copia (arranca la aplicación y `reconcile` da 0).
3. **Migraciones identificadas** y explicadas (esquema aditivo o datos), con su reversión probada en aislamiento.
4. **Riesgos explicados** y criterios de reversión definidos de antemano (p. ej., tasa de errores 5xx > 1 % durante 5 min, `reconcile` con hallazgos nuevos, caída de ventas procesadas).
5. **Aprobación explícita adicional** del propietario para el despliegue (esta aprobación de alcance no lo incluye).

**Procedimiento de despliegue (por cambio):** rama específica → pruebas en entorno aislado con datos sintéticos → revisión de Claude (diff + pruebas) → fusión → imagen construida y probada en un entorno de ensayo con una copia anonimizada (`make-staging-copy.mjs`) → ventana acordada → respaldo previo (punto 1) → despliegue → comprobaciones de salud, `reconcile` y humo (factura, pago, reporte) → monitoreo reforzado 24 h.

**Reversión:** (a) sin cambios de datos: revertir la imagen en Dokploy a la versión anterior; (b) con cambios de esquema aditivos: la imagen anterior sigue funcionando (patrón expandir/contraer) y los índices o tablas nuevas se eliminan después si hace falta; (c) con cambios de datos: **no** revertir solo la imagen; restaurar la instantánea previa en un entorno aislado, comparar y decidir con el propietario; (d) por empresa (después de PM-E2): restaurar el archivo de esa empresa. Cada elemento de la matriz tiene su método.

## 10. Medidas preventivas antes de cada cambio

Revisar el estado de Git y no sobrescribir trabajo sin confirmar; rama específica; instrucciones técnicas con criterios de aceptación; datos sintéticos únicamente; base temporal; respaldo y ensayo previos (§9) si se toca producción; `reconcile` antes y después; verificación de aislamiento multiempresa; ningún cambio de tablas, columnas o registros sin procedimiento aprobado; cambios pequeños y verificables; documentación del cambio y de su reversión.

## 11. Estimación de esfuerzo total (orden de magnitud, trabajo de Codex + revisión)

| Fase | Pendiente | Observación |
|---|---|---|
| A | 3–4 semanas | Dominado por PM-A10 (firma) y PM-A12 (sesión) |
| B | 4–6 semanas | PM-B6 fase 2 y PM-B9 son los más grandes y de mayor riesgo |
| C | 3–5 semanas | Depende de decisiones de proveedor/costo (PM-C2, C5) |
| D | 2–3 semanas | PM-D1/D2/D3/D4 en la primera semana |
| E | 10–16 semanas | PM-E2/E3; solo si el crecimiento lo exige |
| F | continuo | Automatizable en gran parte |

Son estimaciones sin base histórica de este proyecto; sirven para ordenar, no para comprometer plazos.

## 12. Qué no se verificó (límites de este plan)

El VPS y producción (sin acceso); restauraciones reales; certificados reales de la DGII; concurrencia entre procesos; rendimiento fuera de la máquina de desarrollo; el cliente en navegador (MT-9); datos reales de uso para calibrar los supuestos de capacidad; el 100 % de las 180 consultas SQL sin filtro de empresa (solo 18 están clasificadas, 162 «pendiente de clasificar»); costos de proveedores (rangos aproximados).

## 13. Aprobación solicitada

Este plan **no se ejecuta**. Para empezar necesito tu aprobación explícita, y propongo avanzar **una corrección a la vez**, con resumen verificable y esperando tu aprobación antes de continuar con la siguiente:

1. **Aprobar la fusión** de `fix/integridad-p1-p2-p5` a `feature/cuadrate-simple-advanced` (P1, P2, P5 y los informes), sin push.
2. **Primera corrección propuesta: PM-C1** (instalar `rclone` y corregir el estado del respaldo cuando falla el envío), por ser la que puede tumbar la plataforma.
3. Orden siguiente sugerido (cada uno con su aprobación): PM-D2 → PM-D1 → PM-D3 → PM-D4 → PM-C8 → PM-B3.
4. Decisiones que necesito de ti, que bloquean elementos concretos: proveedor/cuentas/costo de almacenamiento externo (PM-C2, C5, C7); custodios de claves (PM-C4); acceso de solo lectura al VPS o un entorno de pruebas equivalente (PM-D9, PM-A14); si habrá remoto de git (PM-A11); si se ejecutan los cambios de esquema aditivos (PM-D1).

**Recordatorio:** la aprobación del plan o de una corrección no autoriza el despliegue a producción.
