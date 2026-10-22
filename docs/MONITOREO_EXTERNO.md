# Monitoreo externo y presupuesto mínimo (PM-C7 / PM-F1)

Objetivo: enterarte **por fuera del servidor** cuando CUÁDRATE se cae, deja de respaldar o se queda sin disco. Si el servidor muere, él mismo no puede avisar; por eso hacen falta dos señales externas. Claude no tiene acceso a estos servicios: tú los creas y solo me pasas **los datos no secretos** que se indican al final.

## 1. Qué ya hace la aplicación (sin costo extra)
- Alertas por correo al superadministrador (`PLATFORM_ALERT_EMAIL`, necesita SMTP): respaldo fallido o de más de 26 h, envío externo del respaldo pendiente, error del programador, tasa alta de errores 5xx, disco bajo, base inaccesible, cadena de auditoría alterada. Cada alerta tiene límite de repetición.
- Latido «dead man's switch»: con `HEARTBEAT_URL` definida, la aplicación hace una petición `GET` cada cierto tiempo a esa URL. Si el servicio externo **deja de recibirla**, te avisa.
- Salud interna: `GET /api/health` (público, sin datos sensibles) y, como superadministrador, la página **Salud del sistema** (respaldos, errores recientes, versión del esquema, índices de numeración, métricas).

## 2. Las dos señales externas (elige un servicio para cada una)
**A. Latido (avisa si el servidor o el proceso mueren, o dejan de ejecutar tareas)**
1. Crea una cuenta en un servicio de «cron/heartbeat monitoring» (por ejemplo Healthchecks.io; hay alternativas equivalentes). Muchos tienen plan gratuito: confirma las condiciones vigentes.
2. Crea un chequeo con **periodo de 5–10 minutos** y **gracia de 10–15 minutos**; configura el aviso a **dos canales** (tu correo y el de Gustavo, o un mensaje al teléfono).
3. Copia la **URL de ping** que te da (es un secreto de baja sensibilidad: quien la conozca podría enviar latidos falsos). Pégala **solo en Dokploy** como `HEARTBEAT_URL`, nunca en el chat ni en el repositorio.
4. Reinicia la aplicación y verifica en el servicio que el chequeo pasa a «verde» en pocos minutos. Para probar el aviso: detén el contenedor unos minutos en una ventana tranquila y confirma que llega la alerta (luego reinícialo).

**B. Disponibilidad desde fuera (avisa si el dominio no responde, falla el certificado o Traefik)**
1. Usa un monitor de disponibilidad (UptimeRobot, Better Stack, Uptime Kuma auto-alojado en **otro** servidor, etc.).
2. Monitoriza `https://<tu-dominio>/api/health` con comprobación cada 1–5 minutos; criterio de éxito: código 200 y que el cuerpo contenga `"ok":true`.
3. Añade, si el servicio lo permite, la **caducidad del certificado TLS** (aviso a 14 y 7 días) y un segundo chequeo a la página principal.
4. Aviso a los mismos dos canales. No pongas el monitor en el mismo VPS que la aplicación.

## 3. Respaldo: que alguien note si falla
- La alerta `backup-offsite` ya cubre un envío externo pendiente (a las 26 h); el correo depende del SMTP, así que **prueba el SMTP** (`docs/FICHA_VARIABLES_PRODUCCION.md` §5).
- Revisa la **bitácora mensual de restauración** (`docs/RESPALDO_GOOGLE_DRIVE.md` §5): una restauración de prueba al mes, anotada con fecha y resultado.

## 4. Presupuesto: qué decidir (sin cifras inventadas)
| Concepto | Qué decidir | Nota |
|---|---|---|
| Monitor de latido | Plan gratuito o de pago | Basta uno gratuito para empezar; confirma límites de chequeos y canales de aviso |
| Monitor de disponibilidad | Plan gratuito o de pago | Idem; valora que permita avisar por varios canales y vigilar el certificado |
| Almacenamiento de respaldos (Google Drive) | Espacio en el plan de Workspace | Estima: tamaño de la base × copias retenidas (30 diarias + mensuales según retención) × cifrado (sin compresión). Con bases pequeñas es poco; se revisa mensualmente |
| Instantáneas del VPS (si el proveedor las ofrece) | Sí/no, y frecuencia | Es una **segunda capa** distinta del respaldo cifrado; útil para restaurar el servidor entero rápido, no sustituye los respaldos de la aplicación |
| Capacidad del VPS | Cuándo subir de plan | Criterio: el mantenimiento mensual revisa CPU/RAM/disco con `Salud del sistema` y `scripts/vps-baseline.sh`; sube de plan antes de que el disco pase del 70 % o la RAM del 80 % sostenida |
| Dominio y correo | Renovación y SMTP | Que el dominio y el SMTP tengan renovación automática y aviso a dos personas |

## 5. Qué me debes pasar (nada secreto)
1. El **nombre del servicio** elegido para cada señal y si ya quedó «verde».
2. Si la alerta de prueba llegó y a qué canales.
3. La decisión sobre instantáneas del VPS y el plan de almacenamiento (solo sí/no y valores aproximados, para dejarlos anotados en el plan).
No me pases la `HEARTBEAT_URL`, tokens ni claves.
