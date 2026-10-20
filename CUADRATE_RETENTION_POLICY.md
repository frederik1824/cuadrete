# CUÁDRATE — Política de retención y seguimiento de clientes

> Documento operativo interno. Los plazos legales de conservación **no están definidos aquí** y quedan **pendientes de validación legal**.

## Reglas que no se rompen
1. **Ninguna cuenta se suspende, bloquea ni elimina por inactividad.** No existe código que lo haga. El interruptor
   `suspension_review_enabled` existe solo como configuración, está **apagado** y la interfaz y la API **no permiten encenderlo** en esta versión.
2. **No hay mensajes automáticos.** `auto_send_enabled` está apagado y bloqueado. Todo mensaje lo prepara y lo confirma una persona, uno a uno.
3. **Ningún dato contable o fiscal se toca** por esta analítica. Una prueba automática verifica que evaluar y medir no cambian suscripciones
   ni borran filas de negocio, y que el código de analítica no importa el servicio de correo.
4. Iniciar sesión no cuenta como actividad. Una empresa que opera una vez al mes no se marca inactiva por eso (umbral por cadencia).

## Cómo se da seguimiento
1. En **En riesgo** se identifican las empresas y se abre su **ficha de salud** (hitos, actividad de 90 días, uso por módulo, por qué
   está en ese estado y qué le falta).
2. Se puede crear una **tarea** (contactar, dar seguimiento, revisar cuenta, otra) con fecha límite y una nota breve **sin datos sensibles**.
   No se permite más de una tarea abierta del mismo tipo por empresa. Cada creación y cierre queda auditado.
3. Para contactar por correo se elige una **plantilla**, se pulsa «Ver mensaje», se revisa y se confirma «Revisé el mensaje y quiero
   enviarlo ahora». El destinatario es el administrador de la empresa con correo verificado; el correo se muestra enmascarado.

## Protecciones del envío
| Protección | Detalle |
|---|---|
| Baja | Cada mensaje incluye un enlace de baja firmado (sin caducidad). Al abrirlo se activa `marketing_opt_out` para la empresa. Los correos transaccionales (verificación, seguridad, facturación) no se ven afectados. |
| Frecuencia | Máximo de contactos por empresa en 90 días (2 por defecto, configurable de 1 a 10). Al alcanzarlo, el envío se bloquea. |
| Baja registrada | Con baja activa no se puede enviar; la ficha lo muestra. |
| Plantillas | Variables permitidas: `{{empresa}}`, `{{contacto}}`, `{{dias_sin_operar}}`, `{{enlace_ayuda}}`. No se permiten enlaces ni variables desconocidas. |
| Fallos | Si el correo falla, **no** se registra el contacto. |
| Bitácora | `platform.retention.task_created`, `task_closed`, `template_updated`, `contact_sent`; sin direcciones de correo. |

## Ayuda para el cliente (no restricción)
Las empresas sin configuración completa o sin primera operación ven una **guía de inicio de 3 pasos** dentro de CUÁDRATE: configurar el
negocio, agregar el primer producto y registrar la primera venta. Se calcula con datos reales, se oculta sola al completarse, se puede
descartar y no bloquea ninguna función.

## Política de almacenamiento de cuentas inactivas
El portal mide cuánto espacio ocupan las empresas por estado de actividad (pestaña Recursos) para decidir con datos. La política concreta
(por ejemplo, avisar y ofrecer exportación antes de cualquier acción) se escribe como **texto informativo** en Configuración y requiere
**validación legal** antes de aplicarse. Hoy no se ejecuta ninguna acción automática sobre cuentas inactivas.

## Pendientes antes de operar a escala
- Validar con asesoría legal los plazos de conservación y el texto de los mensajes de seguimiento.
- Confirmar `APP_URL` en producción (el enlace de baja se construye con esa dirección).
- Probar un envío real por SMTP con una cuenta de prueba.
