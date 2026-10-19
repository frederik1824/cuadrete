# Entregabilidad de correo

Use un proveedor SMTP con reputación, TLS y autenticación, y un remitente de un dominio propio. Configure `PLATFORM_SMTP_HOST`, `PLATFORM_SMTP_PORT`, `PLATFORM_SMTP_USER`, `PLATFORM_SMTP_PASS` y `PLATFORM_SMTP_FROM`. Ejecute `node scripts/check-mail.mjs destinatario@dominio` para verificar conexión y autenticación y enviar un mensaje de prueba. En `APP_ENV=staging`, los destinatarios tienen que pertenecer a `STAGING_MAIL_ALLOWLIST`.

## DNS

Publique los valores exactos que entrega su proveedor; no invente selectores ni hosts:

- **SPF** (TXT en `@`): `v=spf1 include:PROVEEDOR-SMTP ~all`. Mantenga un único registro SPF y consolide proveedores si es necesario.
- **DKIM** (TXT o CNAME en `SELECTOR._domainkey`): use la clave/host que entrega el proveedor.
- **DMARC** (TXT en `_dmarc`): comience con `v=DMARC1; p=none; rua=mailto:dmarc@TU-DOMINIO; adkim=r; aspf=r`; revise informes y avance a `quarantine`/`reject` cuando todos los emisores legítimos estén alineados.

Compruebe DNS con `dig TXT dominio`, `dig TXT selector._domainkey.dominio` y `dig TXT _dmarc.dominio`, luego envíe a buzones de prueba y revise autenticación SPF, DKIM y DMARC en encabezados y paneles del proveedor. Proteja la cuenta SMTP con una contraseña exclusiva y rote credenciales ante incidentes.

Las plantillas actuales añaden pie legal en texto y HTML. Antes de activar correo real, verifique nombre legal, año, enlaces de ayuda, dominio y remitente de respuesta.
