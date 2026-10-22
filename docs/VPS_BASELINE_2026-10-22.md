# Medición del VPS (solo lectura) — 2026-10-22 (PM-D9 / PM-A14)

Resultado de `scripts/vps-baseline.sh` ejecutado por el propietario en el VPS de producción. Sin secretos (el script imprime solo nombres de variables). El VPS **aloja otras aplicaciones además de CUÁDRATE** (Dokploy, otras apps, un relé y un servicio de media), así que los recursos son compartidos.

## Recursos
| Concepto | Valor | Lectura |
|---|---|---|
| Sistema | Ubuntu 24.04.4 LTS, 4 días activo | 79 actualizaciones pendientes (1 de seguridad); no pasar a 26.04 ahora |
| CPU | 1 vCPU (AMD EPYC), carga 0,3 | Holgada hoy; una compilación de imagen la satura unos minutos |
| Memoria | 3.915 MB totales, 2.024 usados, 1.890 disponibles, **sin swap** | Margen razonable, pero sin red de seguridad si algo crece |
| Dokploy | ~1 GB de RAM (el mayor consumidor) | CUÁDRATE usa ~68 MB |
| Disco | 48 GB, 29 % usado (34 GB libres); SSD | Amplio |
| Escritura sincronizada | ~1 ms por escritura (2.048 en 3,2 s) | Muy buena: no es cuello de botella para SQLite con `synchronous=FULL` |
| Contenedores | Sin límites de memoria ni CPU configurados | Un contenedor descontrolado puede afectar a los demás |
| Imágenes Docker | 9 imágenes, 10,6 GB; caché de compilación 553 MB | No limpiar a ciegas |

## CUÁDRATE en producción (versión anterior al plan)
- Contenedor `cuadrate-cuadrateerp-…` en estado healthy; `NODE_ENV=production`, `TRUST_PROXY=1`, `REQUIRE_EMAIL_VERIFICATION=1`.
- Variables definidas: `APP_URL`, `ALLOWED_ORIGINS`, `PLATFORM_ADMIN_EMAILS`, `DB_PATH`, `BACKUP_DIR`, `BACKUP_RCLONE_REMOTE`, `BACKUP_ENCRYPTION_KEY`, `SECRETS_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`, `PLATFORM_SMTP_HOST`, `PLATFORM_SMTP_FROM`, `PLATFORM_ALERT_EMAIL`, `HEARTBEAT_URL`, `RCLONE_CONFIG_GDRIVE_TYPE`.
- No definidas (correcto): `AUTO_PURGE`, `ALLOW_DEMO_REGISTER`, `DISABLE_COMPRESSION`, `ECF_TRUSTED_CA_PEM_DIR`, `LEGAL_ENFORCE_FINAL`, límites de peticiones.
- Datos: `/data/prod.db` ≈ 1,2 MB y su `-wal` ≈ 4,2 MB (el WAL supera a la base; lo gestionará el mantenimiento de PM-D8); 3 respaldos locales (2,3 MB), el último del 2026-10-21 20:01 UTC.
- No se pudo comprobar la cuenta de demostración (no hay `sqlite3` en el servidor): se verifica con `node` dentro del contenedor.

## Hallazgos a atender (antes o junto al despliegue)
1. **Puertos escuchando en todas las interfaces:** 22 (SSH), 80/443 (Traefik), **3000 (panel de Dokploy)**, 2377 y 7946 (Docker Swarm) y 3001. Hay que comprobar el cortafuegos del proveedor/`ufw` y cerrar al exterior 2377/7946 (y 4789/udp) y restringir 3000.
2. **Sin swap y sin límites por contenedor:** añadir 2 GB de swap y fijar un límite de memoria (768 MB, nunca menos de 512 MB) a CUÁDRATE.
3. **Compilación en un servidor compartido de 1 vCPU:** desplegar en ventana tranquila; valorar compilar la imagen fuera del VPS.
4. Acceso: `root` por contraseña. Pasar a usuario normal con llave SSH y desactivar contraseña (mantenimiento posterior).
5. `prod.db` con permisos 0644 dentro del volumen: bajo riesgo; endurecer a 0600 en el mantenimiento.
