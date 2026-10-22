# Ensayo de migración con una copia real de producción — 2026-10-22

**Qué se hizo:** con el respaldo `devs_erp-20261021-200107.db` de producción (9 empresas, 9 usuarios, esquema 0, 88 tablas, integridad ok), se arrancó la imagen nueva (`feature/cuadrate-simple-advanced`) en Docker local, con `NODE_ENV=production`, claves sintéticas y un remoto de respaldo ficticio. Ninguna clave real ni dato salió del equipo; copia y contenedor se eliminaron al terminar (también la descarga de `~/Downloads`).

## Resultado
| Comprobación | Resultado |
|---|---|
| Migraciones | 1–4 aplicadas en el primer arranque; en el segundo arranque, ninguna |
| Respaldo previo | `premigracion-v0-a-v4-…db` creado (permisos 0600), integridad ok, mismas filas por tabla que el original |
| Base migrada | `user_version = 4`, `integrity_check = ok`, `foreign_key_check` sin violaciones |
| Filas por tabla | **Sin cambios** en las 88 tablas originales; 4 tablas nuevas (`app_state`, `audit_log`, `audit_log_purge`, `idempotency_keys`) |
| Índices únicos de numeración | Los 3 creados (ventas, pagos, compras): no había duplicados |
| Huella de configuración / versión de secretos | Guardadas en `app_state` |
| `/api/health` | `{"ok":true,"db":"ok"}` en menos de 1 s |
| Conciliación de solo lectura (20 comprobaciones) | **Sin hallazgos** |

## Lo que NO cubre este ensayo
- Inicio de sesión con 2FA y descifrado de secretos con las claves reales (las claves de producción no se usaron).
- Envío real a Google Drive y restauración de un `.enc` (pendiente de la configuración de Drive).
- Rendimiento con la carga real del VPS compartido.

---

# Segundo ensayo: código integrado (plan maestro + producción `cuadrete` main) — 2026-10-22

Copia usada: el respaldo más reciente de producción (9 empresas, 9 usuarios, esquema 0, 88 tablas). Imagen construida desde `integracion/plan-maestro-y-limpio` (commit `95585df`), `NODE_ENV=production`, claves sintéticas, remoto de respaldo ficticio. Copia, contenedor, imagen y descarga eliminados al terminar.

| Comprobación | Resultado |
|---|---|
| Arranque hasta `/api/health` | 1 s; migraciones 1–4 aplicadas; 2.º arranque: ninguna migración |
| Respaldo previo | `premigracion-v0-a-v4-…` (0600). Idéntico al original salvo `sessions` (3 → 0: purga de sesiones caducadas que hace el arranque antes del respaldo; inocuo) |
| Base migrada | versión 4, integridad ok, 0 violaciones de claves foráneas, 3 índices únicos de numeración |
| Datos de las 9 empresas | Sin pérdidas. Las diferencias son las de una empresa de prueba creada en el ensayo (53 cuentas, 7 impuestos, 22 numeraciones… = 1/9 de las existentes) y los derivados de analítica/salud al arrancar |
| Protección de rutas sin sesión | 401 en analítica, retención, recursos, reseñas, guía, notificaciones y ventas; baja pública con token basura: 400 |
| Con usuario normal (registro + verificación en la copia + login) | `auth/me`, guía, notificaciones, reseñas y ventas: 200; rutas de plataforma (analítica y retención): **403** |
| Idempotencia | Misma factura con la misma llave: mismo número (B0200000001) y `Idempotent-Replay: true` |
| Bitácora de auditoría | Filas por la creación del ítem y de la factura |
| Registros del contenedor | 0 apariciones de `token=` (los correos de plataforma no registran cuerpos en producción) |
| Conciliación de solo lectura (20 comprobaciones) | **Sin hallazgos** |

No cubre: inicio de sesión del superadministrador con 2FA real, envío al almacenamiento externo, restauración de un `.enc`, rendimiento con la carga real del VPS.
