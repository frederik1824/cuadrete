# Ficha de variables de producción — valores recomendados (B-6)

El propietario pidió que Claude **configure** las decisiones de configuración con los valores recomendados (2026-10-21). Claude **no tiene acceso a Dokploy ni al VPS**, así que esta ficha es la configuración que debes pegar en Dokploy → Environment. **Los secretos van solo ahí; nunca en el chat ni en el repositorio.** Plantilla sin valores: `deploy/dokploy.env.example`.

## 1. Respuestas a las cinco preguntas
| Pregunta | Respuesta adoptada | Por qué |
|---|---|---|
| ¿Producción tiene clientes reales? | **No: todos los clientes actuales son de prueba (confirmado por el propietario, 2026-10-21)** | El riesgo de pérdida es hoy bajo en valor, **pero** es el momento de probar respaldos y restauración antes de aceptar datos reales; no registres clientes reales sin cumplir `LEGAL_ENFORCE_FINAL` y la revisión legal |
| ¿SMTP configurado? | **Pendiente: no puedo comprobarlo.** Es **obligatorio configurarlo antes de abrir al público** (verificación de correo y recuperación de contraseña dependen de él) | Sin SMTP, en producción el sistema no envía correos |
| `AUTO_PURGE` | **Desactivado** (no definir la variable) | Evita borrados irreversibles de empresas cerradas hasta tener copias externas probadas |
| `TRUST_PROXY` | **`1`** (un salto: Traefik de Dokploy) | Los límites de peticiones y las IP de auditoría dependen de ello |
| Compresión (`DISABLE_COMPRESSION`) | **No definir** (compresión de la aplicación activa) | Solo pasar a `1` cuando se compruebe que Traefik comprime |

## 2. Variables no secretas (valores recomendados)
```
NODE_ENV=production
PORT=4000
APP_URL=https://<dominio-de-la-app>
ALLOWED_ORIGINS=https://<dominio-de-la-app>
TRUST_PROXY=1
REQUIRE_EMAIL_VERIFICATION=1
PLATFORM_ADMIN_EMAILS=<tu-correo>,<correo-de-gustavo>
DB_PATH=/data/prod.db
BACKUP_DIR=/data/backups
BACKUP_RCLONE_REMOTE=GDRIVE:respaldos        # ver docs/RESPALDO_GOOGLE_DRIVE.md
PLATFORM_ALERT_EMAIL=<correo-que-recibe-las-alertas>
```
Dejar **sin definir** (valores por defecto seguros): `AUTO_PURGE`, `ALLOW_DEMO_REGISTER`, `ALLOW_PRIVATE_SMTP`, `DISABLE_COMPRESSION`, `API_LIMIT_PER_MINUTE`, `AUTH_LIMIT_PER_MINUTE` (solo para entornos de prueba de carga), `SESSION_RENEW_MINUTES` (5), `SLOW_QUERY_MS` (50), `SHARE_LINK_DAYS` (90), `BACKUP_RCLONE_TIMEOUT_MS` (900000).
`LEGAL_ENFORCE_FINAL`: **no definir** hasta que un abogado revise los textos legales.

## 3. Secretos (valores que solo tú generas y guardas — ver `docs/CUSTODIA_DE_CLAVES.md`)
`BACKUP_ENCRYPTION_KEY`, `SECRETS_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`, credenciales de Google Drive (`RCLONE_CONFIG_GDRIVE_*`), `PLATFORM_SMTP_HOST`, `PLATFORM_SMTP_PORT`, `PLATFORM_SMTP_USER`, `PLATFORM_SMTP_PASS`, `PLATFORM_SMTP_FROM`.

## 4. Facturación electrónica (en demo, sin tocar)
- **No definas** `ECF_TRUSTED_CA_PEM_DIR`: con `NODE_ENV=production` el receptor público de e-CF responde **503** (falla cerrado), coherente con que la facturación electrónica siga en demo.
- La vulnerabilidad de `node-forge` sin parche sigue abierta; afecta solo a la lectura del certificado `.p12` y a la firma e-CF (en demo). No subas certificados reales de producción hasta resolverla.

## 5. Después de pegarlas (comprobaciones de solo lectura)
Con la aplicación arrancada: `https://<dominio>/api/health` devuelve `{"ok":true}`; como superadministrador con 2FA, `Respaldos` lista copias; el registro de un correo de prueba envía el correo de verificación (si no, SMTP falta o está mal).
