# Segundo superadministrador de la plataforma — procedimiento

Decisión del propietario (2026-10-21): el segundo superadministrador será **Gustavo Reyes** (correo corporativo indicado por el propietario). Referencias: `SEGURIDAD_MULTITENANT_CUADRATE.md` (MT-5), PM-A15.

> **Qué NO se hace:** no se envían contraseñas por el chat ni se escriben en el repositorio; yo no creo cuentas ni fijo contraseñas en producción (no tengo acceso). La cuenta la crea el propietario en el servidor y Gustavo cambia la contraseña él mismo en su primer acceso.

## 1. Requisitos previos
- **Pendiente de código (en cola para Codex):** `scripts/provision-platform-admin.mjs` crea **una empresa nueva** (con el RNC de la entidad) por cada superadministrador que aprovisiona; un segundo usuario dejaría **dos empresas con el mismo RNC** (problema que MT-2 cerró para el registro público). La corrección hará que el segundo usuario se cree **dentro de la empresa de plataforma existente**. **No ejecutes el script para Gustavo hasta que esa corrección esté fusionada.**
- Variable `PLATFORM_ADMIN_EMAILS` con los correos de **ambos** superadministradores separados por coma (en Dokploy). Sin esto, la cuenta no será reconocida como superadministradora.

## 2. Pasos (cuando la corrección esté lista)
1. Dokploy → Environment: `PLATFORM_ADMIN_EMAILS=<tu-correo>,<correo-de-gustavo>` y reinicia la aplicación.
2. En la consola del contenedor ejecuta (la contraseña temporal la eliges tú, **solo en esa línea de comandos**, nunca en el chat):
```bash
PLATFORM_EMAIL=<correo-de-gustavo> PLATFORM_NAME="Gustavo Reyes" PLATFORM_PASSWORD='<contraseña-temporal>' node scripts/provision-platform-admin.mjs
```
   (mínimo 8 caracteres, distinta del correo; usa una larga y aleatoria).
3. Entrégale la contraseña temporal **por un canal distinto** al correo donde recibirá avisos (llamada, mensaje cifrado).
4. En su primer acceso Gustavo debe: (a) iniciar sesión, (b) **activar el 2FA** (el sistema lo exige a los superadministradores), (c) **cambiar la contraseña** en «Mi cuenta → Cambiar contraseña» (cierra las demás sesiones).
5. Comprueba como superadministrador que Gustavo aparece en el panel y que sus acciones quedan en la auditoría de plataforma (`platform_audit`); luego **deja constancia** en tu registro operativo.

## 3. Buenas prácticas y límites
- Ambos superadministradores **reciben avisos por correo** de acciones críticas (purga, respaldos) si el SMTP está configurado (PM-A5).
- Si cualquiera de las dos cuentas se compromete: quita su correo de `PLATFORM_ADMIN_EMAILS`, reinicia, invalida sus sesiones y rota las claves (ver `docs/CUSTODIA_DE_CLAVES.md` §4).
- Una contraseña temporal compartida es un riesgo mientras no se cambie: si Gustavo no entra en 24 h, restablece la cuenta.
