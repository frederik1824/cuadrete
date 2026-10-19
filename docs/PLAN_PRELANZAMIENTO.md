# Plan de pre-lanzamiento — del sistema actual a un piloto con clientes reales

Meta: poder abrir un **piloto cerrado de 3 a 5 negocios** con seguridad, respaldos probados, monitoreo, trazabilidad contable y una suite que evite regresiones. Reparto: **Codex** construye y prueba el código y los scripts; **Claude** especifica, revisa cada entrega, la verifica en el navegador y la integra; **el usuario** hace lo que requiere cuentas, dinero, DNS o decisiones legales.

## 1. Oleadas y paquetes (WP = work package)

### Oleada A — fundamentos (en paralelo, sin dependencias entre sí)

**A1 · Secretos y seguridad del código** (WP0 + WP7)
- **WP0 Cifrado de secretos por empresa.** Hoy `companies.ecf_settings` guarda `cert_p12` (certificado con clave privada) y `cert_password` en texto plano; revisar también contraseñas SMTP por empresa y cualquier token de terceros. Cifrar con AES-256-GCM usando una clave de servidor (`SECRETS_ENCRYPTION_KEY`, distinta de `MFA_ENCRYPTION_KEY`; obligatoria en producción, advertencia en desarrollo), con identificador de versión de clave para rotarla. Módulo `server/src/secrets.js` (`encryptSecret/decryptSecret`, reutilizar el patrón de `auth.js`). **Migración idempotente** que cifra lo ya guardado al arrancar y no rompe lo cifrado. Que las lecturas descifren solo donde se usa (firma e-CF, envío de correo), nunca en respuestas de API. La exportación de datos de la empresa **no** incluye el certificado en claro (incluye indicador `has_certificate`) y la purga lo borra. Pruebas: round-trip, migración sobre datos reales sembrados, clave equivocada falla sin filtrar datos, ninguna respuesta de la API contiene los valores, rotación de clave.
- **WP7 Higiene de seguridad.** `npm audit` de servidor y cliente con triage documentado (`docs/SEGURIDAD_DEPENDENCIAS.md`: qué se corrige, qué se acepta y por qué); política de versiones fijas; `SECURITY.md` y `client/public/.well-known/security.txt` con el correo de seguridad de `server/legal/entity.json`; script `scripts/secret-scan.mjs` que falla si el repositorio contiene claves, tokens o contraseñas evidentes; revisión del CSP con un dominio real (variable `APP_URL`) y cabeceras para producción; confirmar que el modo producción rechaza arrancar si faltan variables críticas (`APP_URL`, `MFA_ENCRYPTION_KEY`, `SECRETS_ENCRYPTION_KEY`, `PLATFORM_ADMIN_EMAILS`) con mensaje claro (`NODE_ENV=production`).

**A2 · Operación: despliegue, respaldos, monitoreo, entornos y correo** (WP1 + WP2 + WP3 + WP4 + WP5)
- **WP1 Despliegue.** Carpeta `deploy/` con: `Caddyfile` (HTTPS automático) y alternativa `nginx.conf`; unidad `systemd` (usuario sin privilegios, reinicio automático, `EnvironmentFile`, límites); `.env.production.example` con **todas** las variables comentadas (qué hace, obligatoria u opcional, ejemplo); `scripts/deploy.sh` (actualiza, instala, compila, migra, reinicia y verifica salud, con rollback simple al commit anterior); apagado ordenado por `SIGTERM` (cerrar servidor y base); configuración de `logrotate`; `docs/DESPLIEGUE.md` paso a paso para un VPS Ubuntu (usuario, firewall `ufw`, Node, clonado, variables, Caddy, systemd, primer arranque, aprovisionar superadmin con `scripts/provision-platform-admin.mjs`, comprobaciones finales). `/api/health` ampliado y **sin datos sensibles** (`{ok, version, uptime, db:'ok'}` y comprobación real de escritura/lectura de la base).
- **WP2 Respaldos fuera del servidor y restauración probada.** Extender `server/src/backup.js`/`scripts/`: copia cifrada (AES-256-GCM, `BACKUP_ENCRYPTION_KEY`) enviada a un destino externo mediante `rclone` configurable (S3, SFTP, WebDAV…: el usuario elige el proveedor) con verificación posterior y retención remota; `scripts/restore.mjs` (descifra, valida integridad, restaura a una ruta indicada, sin pisar la base viva salvo `--confirm`); **ensayo automatizado de restauración** (`scripts/restore-drill.mjs`): restaura el último respaldo en una base temporal, compara conteos de tablas y deja un informe con fecha; prueba de servidor que cubre cifrado/descifrado/restauración y detecta un respaldo corrupto; `docs/RESPALDOS_Y_RESTAURACION.md` con el procedimiento de emergencia y la bitácora del último ensayo.
- **WP3 Monitoreo y alertas.** `server/src/alerts.js`: alertas por correo al superadministrador (`PLATFORM_ALERT_EMAIL`) con **limitación de repetición** para: respaldo fallido o más antiguo de 26 h, error del programador, tasa alta de 5xx, disco bajo, base inaccesible; latido «dead man's switch» (ping periódico a una URL externa `HEARTBEAT_URL`, p. ej. Healthchecks.io, de modo que si el servidor muere, el servicio externo avisa); tarjeta de salud en el panel de plataforma (estado de respaldos, últimos errores agregados, versión). Documentar el uso de un monitor externo gratuito.
- **WP4 Entorno de pruebas separado.** Variable `APP_ENV=staging`: banner visible «ENTORNO DE PRUEBAS» en la interfaz, **el correo solo sale a una lista blanca** (`STAGING_MAIL_ALLOWLIST`, nunca a clientes), base y respaldos separados, `scripts/make-staging-copy.mjs` que copia la base de producción **anonimizando** correos, nombres, RNC, teléfonos y direcciones, y `scripts/seed-staging.mjs` con datos sintéticos. Cubrir con pruebas: en staging un correo a una dirección fuera de la lista blanca no se envía.
- **WP5 Correo.** `docs/CORREO_ENTREGABILIDAD.md` (registros SPF, DKIM y DMARC con plantillas, cómo comprobarlos y qué proveedores SMTP sirven); `scripts/check-mail.mjs` (verifica conexión, TLS y autenticación, y envía un mensaje de prueba); botón «Enviar correo de prueba» en el panel de plataforma (solo superadministrador, limitado); plantillas de correo revisadas (texto + HTML, pie con la entidad, enlace de ayuda).

**A3 · Calidad automática** (WP6)
- Suite en navegador con **Playwright Test** como dependencia de desarrollo (justificada: es la herramienta estándar para esto y hoy solo hay un script con `playwright-cli`). Arranca un servidor efímero con base temporal y correo capturado (puerto aleatorio, sin tocar datos reales). Casos mínimos: registro con confirmación de contraseña y botón «Ya tengo una cuenta»; aceptación de documentos legales (incluido el perfil Cajero en `/pos`); guía de bienvenida y su omisión de pasos sin permiso; crear cliente, crear factura, registrar cobro; importar clientes con CSV con errores; invitar usuario y aceptar invitación; reportar un pago y que el superadministrador lo apruebe (con TOTP generado en la prueba); tope de usuarios; solo lectura por exceso de plan; barrido de pantallas a 375 y 1366 px sin errores de consola ni desbordes (integrar `client/e2e/sweep.mjs`); landing y precios.
- `npm run verify` en la raíz: pruebas del servidor + `tsc` + build + secret-scan + e2e, con salida clara y código de error; `docs/CALIDAD.md` y un flujo de GitHub Actions de ejemplo (`.github/workflows/verify.yml`) aunque aún no haya remoto.

### Oleada B — trazabilidad y cuenta del cliente (después de A; en paralelo entre sí)

**B1 · Bitácora de cambios por empresa** (WP8). Tabla `audit_log (id, company_id, user_id, entity_type, entity_id, action, summary, changes JSON, ip, created_at)` **inmutable** (sin rutas de borrado), alimentada por un envoltorio central en las rutas de ventas, compras, pagos, contactos, ítems, bancos, contabilidad, usuarios y configuración (crear, editar, anular, eliminar, aplicar pago, cambios de numeración y de períodos) sin reescribir cada ruta; cambios resumidos (campo, antes, después) **sin guardar contraseñas ni secretos**; pestaña «Actividad» en cada documento y pantalla «Bitácora» con filtros (usuario, entidad, fecha, acción) y exportar CSV (con neutralización de fórmulas); visible solo para administradores y perfil Contador; entra en exportación y purga; retención configurable. Pruebas de aislamiento, inmutabilidad y cobertura de acciones críticas.

**B2 · Seguridad de cuenta del cliente** (WP10). Aviso para que administradores activen el 2FA (con «recordar luego»), pantalla «Sesiones» (dispositivo, IP aproximada, último uso, cerrar una o todas), aviso por correo en inicio de sesión desde un dispositivo nuevo, y forzar el cambio de contraseña tras restablecimiento por el administrador.

**B3 · Ayuda y métricas** (WP11). Centro de ayuda (`/ayuda/centro`) con artículos en Markdown dentro del repositorio (renderizador seguro ya existente en `Legal.tsx`) y búsqueda simple; página «Novedades» alimentada por `CHANGELOG.md`; cifras **agregadas** en el panel de plataforma (porcentaje que completa «Primeros pasos» y cada guía, usuarios activos por semana, empresas por plan); sin datos personales ni contenido de negocio.

### Oleada C — un mismo usuario, varias empresas (después de B1; paquete delicado)

**C1 · Multiempresa para contadores** (WP9). Tabla `memberships (user_id, company_id, role/profile_id, active)`; selector de empresa en el menú superior; la sesión lleva la **empresa activa** y `req.cid` se deriva de ella (no de `users.company_id`); invitar a un contador existente a otra empresa; cuentas separadas para tope de usuarios y facturación; auditoría y aislamiento: cada ruta debe comprobar la pertenencia. Este cambio toca el corazón del aislamiento: exige **ampliar el barrido `tenant-sweep` con usuarios de varias empresas**, revisión mía línea por línea y un periodo de pruebas dedicado.

## 2. Lo que no es código (responsable: usuario)

1. Contratar y preparar el VPS (y el almacenamiento externo de respaldos); dominio y DNS (A/AAAA, SPF, DKIM, DMARC); cuenta SMTP real.
2. Definir quién recibe alertas (`PLATFORM_ALERT_EMAIL`) y abrir el monitor externo con el latido.
3. **Consulta al DGII** sobre qué certificación o autorización exige ofrecer facturación electrónica a terceros.
4. **Revisión legal** de los siete textos y completar los datos del SLA; **registro de la marca** y del nombre del producto.
5. **Piloto cerrado:** elegir 3 a 5 negocios, un contador dominicano que revise 606/607/608/IT-1, y una persona que dé seguimiento semanal.
6. **Revisión de seguridad externa** antes de superar unas decenas de clientes.

## 3. Orden, dependencias y criterios de salida

| Oleada | Entra a | Criterio de salida |
|---|---|---|
| A (A1, A2, A3) | revisión y verificación de Claude | Todas las pruebas y `npm run verify` en verde; cifrado de certificados verificado con datos reales; ensayo de restauración ejecutado y documentado; despliegue probado en una máquina limpia (o simulación documentada) |
| B (B1, B2, B3) | tras A | Bitácora cubre las acciones críticas; sesiones y 2FA verificados en navegador |
| C (C1) | tras B1 | Barrido de aislamiento ampliado en verde; revisión manual de cada ruta |

**Listo para piloto** = A completa + los puntos 1 a 4 de la sección 2 + B1. Lo demás puede ir en paralelo al piloto.

## 4. Riesgos y reglas de trabajo

- Cada entrega de Codex se **verifica con datos reales** y en navegador antes de integrar (en este proyecto, varias entregas «verdes» tenían fallos de seguridad o de pantalla).
- Tras cada fusión: buscar marcas de conflicto, `tsc` con su código de salida y pruebas completas.
- Nada destructivo contra datos reales sin copia de seguridad previa y permiso explícito.
- El cifrado de secretos y la multiempresa son los dos cambios con mayor riesgo de pérdida de datos: copia previa obligatoria y migraciones idempotentes.
