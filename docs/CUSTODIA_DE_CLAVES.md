# Custodia de claves y secretos — CUÁDRATE

Decisión del propietario (2026-10-21): la custodia principal de las claves queda en **su Mac**, y el **segundo custodio es Gustavo Reyes** (confirmado después). Referencias: `BACKUP_DISASTER_RECOVERY_CUADRATE.md` (§6, BD-4), PM-C4.

> **Riesgo y cómo se cubre:** con un solo dispositivo y un solo custodio, perder o dañar la Mac dejaría **irrecuperables** las copias de seguridad cifradas, los certificados `.p12` de e-CF, las contraseñas SMTP y los secretos 2FA guardados en la base. Por eso el propietario designó un **segundo custodio (Gustavo Reyes)**; el procedimiento está en §5 y el mínimo de protección del custodio principal en §3.

## 1. Inventario de secretos (qué es, qué se rompe si se pierde)
| Secreto | Para qué sirve | Si se pierde |
|---|---|---|
| `BACKUP_ENCRYPTION_KEY` | Cifra/descifra los respaldos externos (`.enc`) | **Todas las copias externas son ilegibles** |
| `SECRETS_ENCRYPTION_KEY` | Cifra certificados `.p12` de e-CF y contraseñas SMTP en la base | Hay que volver a cargar certificados y contraseñas de **cada empresa** |
| `MFA_ENCRYPTION_KEY` | Cifra los secretos del 2FA | **Nadie con 2FA puede entrar** (hay que restablecer el 2FA de cada usuario) |
| Credencial de Google Drive (JSON de la cuenta de servicio o token OAuth) | Subir respaldos | No se pueden subir copias nuevas (las existentes siguen en Drive) |
| Credenciales SMTP | Correos de verificación y recuperación | No salen correos |
| Contraseñas de superadministradores | Acceso al panel | Se restablecen por el procedimiento de aprovisionamiento |

## 2. Cómo generarlas (en tu Mac, no en el chat)
```bash
openssl rand -hex 32   # una ejecución por cada clave: BACKUP_ENCRYPTION_KEY, SECRETS_ENCRYPTION_KEY, MFA_ENCRYPTION_KEY
```
- Genera **tres valores distintos**. **Nunca** me los envíes ni los guardes en el repositorio.
- Pégalos directamente en Dokploy → Environment.

## 3. Dónde guardarlas (mínimo recomendado sin segundo custodio)
1. **Llavero de macOS / app Contraseñas**: una nota segura por clave, con el nombre de la variable y la fecha de creación.
2. **Activa FileVault** (Ajustes del sistema → Privacidad y seguridad). Sin disco cifrado, las claves y las copias descargadas quedan expuestas si se pierde el equipo.
3. **Copia de seguridad fuera de la Mac** (elige al menos una): Time Machine **cifrado** en un disco externo guardado aparte, o un archivo cifrado con una frase larga (por ejemplo `age`/`gpg`) en un lugar distinto de la Mac (otro disco, otra cuenta). **Nunca** guardes las claves en el mismo lugar que las copias de respaldo sin cifrar.
4. **Prueba de acceso trimestral:** abre cada copia de clave y comprueba que sigue legible.

## 4. Versionado y rotación
- `SECRETS_ENCRYPTION_KEY` admite versiones (`SECRETS_ENCRYPTION_KEY_VERSION` y `SECRETS_ENCRYPTION_KEY_V1`, `_V2`…): al rotar, **conserva las claves anteriores** mientras existan datos o copias que las usen.
- `BACKUP_ENCRYPTION_KEY` hoy **no** tiene identificador de versión en el formato del archivo: si la rotas, **guarda la clave anterior** para poder restaurar copias antiguas (mejora pendiente PM-C4).
- Rota todas las claves y credenciales **tras cualquier incidente** de seguridad o si cambia quien tenga acceso.

## 5. Segundo custodio: Gustavo Reyes (decisión adoptada)
Con esto el riesgo de «un único dispositivo y un único custodio» queda cubierto, siempre que se haga bien:
1. **Qué guarda Gustavo:** una **copia sellada** de las tres claves de cifrado (`BACKUP_ENCRYPTION_KEY`, `SECRETS_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`) y de la credencial de Google Drive de escritura **solo si** decides que la guarde (no es imprescindible para restaurar; sí lo son las tres claves).
2. **Cómo se entregan (nunca por chat, correo ni mensajería sin cifrar):** en persona, en un sobre cerrado o en un archivo cifrado con una frase larga que le entregues **por otro medio**. Anota la fecha de entrega.
3. **Dónde las guarda él:** en su propio gestor de contraseñas o en un lugar físico seguro, **distinto** de su equipo de trabajo; **no** en el servidor, **no** en el repositorio.
4. **Independencia:** como Gustavo también será superadministrador, el compromiso de su cuenta de la plataforma **no** debe dar acceso a las claves: no las guardes en el mismo dispositivo ni cuenta que usa para entrar al panel.
5. **Prueba semestral:** cada seis meses uno de los dos (tú o él) **descifra una copia real** con su copia de las claves y lo anotan en `docs/bitacora-respaldos/`. Una clave que nunca se probó no cuenta como custodiada.
6. **Rotación y salida:** si cambia quien custodia (por ejemplo, Gustavo deja la empresa), se **rotan** las claves y se actualizan las copias (ver §4).

## 6. Verificación ligada a los respaldos
La prueba mensual de restauración (`docs/RESPALDO_GOOGLE_DRIVE.md` §5) **incluye** comprobar que la clave guardada realmente descifra la última copia. Una clave que nunca se probó no cuenta como custodiada.
