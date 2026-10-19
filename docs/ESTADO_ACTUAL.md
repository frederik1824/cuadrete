# Estado actual de Devs_ERP — 14/10/2026 (rama `redisenio-integral`)

Verificado por Claude: 28/28 pruebas del servidor, cliente compila, barrido con `playwright-cli` sobre 60 rutas × 375/1366 px → 0 errores de consola, 0 respuestas ≥ 400, 0 campos sin etiqueta, 0 desbordes.

## 1. Hecho

| Área | Qué existe |
|---|---|
| Ventas | Facturas B01/B02/B14/B15 y e-CF E31/E32/E44/E45, recurrentes, cotizaciones, conduces (asociables a factura), órdenes, notas de crédito, **notas de débito (B03/E33)**, **anticipos** de clientes |
| Compras | Facturas, pagos, gastos menores, recurrentes, órdenes, notas de débito de proveedor, **anticipos** a proveedores |
| POS | Cajas, turnos con arqueo, cobro mixto, ticket 80 mm, devoluciones, ingresos/retiros, rol cajero |
| Documentos | PDF, envío por correo (SMTP), WhatsApp, enlace público, historial de envíos, recordatorios de cobro (**solo manuales**, ver 2.1) |
| Inventario | Productos, combos, variantes, almacenes, listas de precios, **importador masivo CSV**, **ajustes físicos con conteo y kardex** |
| Bancos | Cuentas, depósitos/retiros/transferencias, **conciliación con extracto CSV y auto-match** |
| Contabilidad | Catálogo, diario, libro diario/mayor, centros de costo, **períodos con cierre/reapertura y bloqueo**, **cierre anual**, **activos fijos y depreciación** |
| Reportes | **14 reportes nuevos (Lote 6):** ventas generales / por vendedor / por almacén, estado de cuenta del cliente, ingresos y compras, transacciones, compras, reporte anual, flujo de caja, auxiliar / movimientos / balanza por tercero, exportar facturas (CSV) e informe para el contador; más: Ventas por cliente/producto, CxC, CxP, valor de inventario, 606/607/608 (con **exportador DGII/Excel**), IT-1, IR-17, ITBIS, impuestos y retenciones, cartas de retención, balance general, estado de resultados, balanza, libro diario/mayor |
| e-CF | Certificado y firma, envío a DGII (sin probar contra DGII), **asistente de habilitación (13 pasos)**, **recepción y aprobación comercial de e-CF de proveedores** (ARECF), E33 |
| Seguridad | **Límite de intentos de login**, **sesiones con vencimiento 12 h**, **perfiles y permisos por módulo** (Administrador, Contador, Vendedor, Cajero, Solo lectura + perfil de compatibilidad; lista blanca en el servidor, pantalla de perfiles, menú y botones según permisos) |
| Operación | **Respaldos automáticos** diarios con verificación de integridad, retención 14/8/6, descarga solo administrador (`docs/RESTAURAR.md`) — la pantalla de gestión está en curso |
| Calidad UI | Design System corregido (KPI, badges, fuentes **locales** Inter/Saira), accesibilidad (etiquetas, 44 px táctil), bundle dividido (entrada 208 kB), 404 con CTA, e2e de regresión funcional |

## 2. Defectos encontrados en lo entregado

1. ~~**Recordatorios de cobro no son automáticos.**~~ **CORREGIDO (`73ad3fe`):** programador horario, fallos registrados y sin reintento dentro de la ventana; probado con servidor real y SMTP caído. Antes: El backlog (TSK-P3-02) los da por completados como "cron job", pero solo existe `POST /delivery/reminders/process`; `index.js` solo programa `runDue()`. Además un fallo de SMTP no se registra y se reintentaría cada hora.
2. ~~**`client/e2e/sweep.mjs` (COR-12) no funciona**~~ **CORREGIDO (`73ad3fe`):** 60/60 rutas limpias a 375 y 1366 px contra la copia real; falla (código 1) con credenciales malas. Antes: no funcionaba con `playwright-cli` 0.1.22: analiza mal el JSON escapado de `run-code`. El plan lo marcaba "verificado".
3. **Fuentes:** Inter, Saira y Manrope están alojadas en `client/public/fonts`; confirmar licencias de distribución de cada archivo de fuente antes de publicar.

Los puntos 1 y 2 los programó Codex y los verificó Claude con el navegador y un servidor real.

## 3. Lo que NO está hecho

### 3.1 Hoja de ruta original (`ROADMAP.md`)

| Prioridad | Pendiente |
|---|---|
| 4 | ~~Flujo de caja~~ hecho (Lote 6) |
| 5 | ~~Reportes administrativos y de ventas~~ hechos (Lote 6). Antes: ventas generales, por vendedor, estado de cuenta por cliente, por almacén, ingresos y compras, transacciones, compras, reporte anual; **contables por tercero:** auxiliar, movimientos agrupados, balanza; **exportar facturas a Excel**; **informe para el contador** |
| 6 | **Nómina** (TSS, ISR, regalía, volantes, IR-3) |
| 8 | **Multimoneda**, **catálogo de vendedores**, **campos adicionales en productos**, términos de pago configurables |
| 9 | **e-CF avanzado:** RFCE (resumen de consumo < RD$ 250 000) y tipos **E41, E43, E46, E47** (solo existen en el asistente de pruebas; el generador de XML cubre E31/E32/E33/E34/E44/E45) |
| 10 | **Bandeja de notificaciones**, **tareas**, **portal de clientes**, **integraciones/API/webhooks**, tienda en línea |

### 3.2 Seguridad y operación (no estaban en la hoja de ruta; detectadas en la auditoría)

- Recuperación de contraseña, 2FA, bitácora de cambios (quién modificó qué).
- Bloqueo de login por IP puede afectar a toda una oficina (decisión pendiente).

### 3.3 Plan de auditoría UI (`docs/auditoria/`)

COR-17/18/19 (estilos en línea, colores sueltos, peticiones duplicadas).

### 3.4 Pendientes de higiene

- La copia de la base de datos real `server/devs_erp.db.bak-20261014-1048` está en el historial de git (commit `aa7a051`); retirarla reescribe commits.
- Features e-CF contra la DGII, correo real y recepción ARECF solo probados localmente, nunca contra servicios reales.

## 4. Orden propuesto (supervisa Claude, programa Codex)

| Lote | Contenido | Estado |
|---|---|---|
| 5a | Corregir defectos 2.1 y 2.2 | **Hecho y verificado** |
| 5b | **Permisos por perfil** (servidor + interfaz) | **Hecho y verificado** con un usuario de cada perfil |
| 5c | **Respaldos automáticos** (servidor) | **Hecho y verificado**; pantalla en Configuración → Respaldos **en curso** |
| 5d | Paginación y orden de listados (COR-11) | **Hecho y verificado** (documentos, contactos, pagos, productos) |
| 5e | Recuperación de contraseña + verificación de correo + endurecimiento para publicar + aislamiento entre empresas (`docs/SEGURIDAD_PUBLICA_SPEC.md`, `docs/auditoria/AISLAMIENTO.md`) | **Hecho y verificado** (38 pruebas, barrido dinámico entre empresas, flujo de reseteo en navegador). Pendiente: bitácora de cambios, 2FA |
| 5g | **Plataforma comercial** (`docs/PLATAFORMA_SPEC.md`, `docs/SUSCRIPCION_SPEC.md`): planes por facturas/monto, ciclo por fecha de registro, estados y solo lectura, «Mi plan», superadministrador con 2FA, bitácora, soporte por tickets, panel (resumen, clientes, ficha, pagos, planes, respaldos) | **Hecho y verificado** (47 pruebas; flujo 2FA y panel en navegador) |
| 5i | **Crecimiento** (`docs/CRECIMIENTO_SPEC.md`, `docs/EQUIPO_LOGO_SPEC.md`): equipo con invitaciones, perfil propio, logo de empresa, asistente «Primeros pasos», centro de importación CSV/XLSX, reporte de pagos con comprobante y recibos, avisos automáticos, tope de usuarios por plan, página pública con precios | **Hecho y verificado** (58 pruebas). Pendiente: instrucciones de pago reales, correo real, pasarela de pago |
| 5j | **Recorrido tutorial** (`docs/TOUR_SPEC.md`): 7 guías (bienvenida, facturación, clientes, inventario, POS, reportes, configuración), motor propio con progreso por usuario, oferta contextual y centro «Guías y ayuda» | **Hecho y verificado en navegador** (administrador, Cajero, móvil 375 px). Pendiente: probar las guías de inventario, POS, reportes y configuración paso a paso |
| 5h | **Cumplimiento y legalidad** (`docs/LEGAL_SPEC.md`, `server/legal/`): documentos públicos, aceptación registrada, exportación de datos, cierre de cuenta (90 días) y purga sin huérfanos, copyright, LICENSE | **Hecho** (técnico). Textos en **borrador**: revisión de abogado dominicano pendiente; faltan SLA_PORCENTAJE, TIEMPO_RESPUESTA, COMPENSACION_SLA |
| 6 | **Reportes faltantes** (14, en 4 familias en paralelo; `docs/REPORTES_SPEC.md`) | **Hecho y verificado** (cifras cruzadas entre reportes, 60 rutas × 375/1366 px limpias) |
| 7 | Vendedores, campos extra de producto, multimoneda | Después |
| 8 | Nómina | Después |
| 9 | e-CF avanzado (RFCE, E41/43/46/47) — requiere los esquemas XSD oficiales de la DGII | Después |
| 10 | Portal de clientes, tareas, bandeja, API/webhooks | Después |

## Devoluciones de ventas (16/10/2026)
- Antes: una nota de crédito sobre una factura **ya pagada** se rechazaba («excede el saldo pendiente»); solo el POS devolvía con reembolso.
- Ahora: botón **Devolución** en la factura (abierta o cobrada) y **Registrar devolución** en el tablero. Se eligen líneas y cantidades (tope: lo vendido menos lo ya devuelto) y se emite la nota de crédito (B04, o E34 si la factura fue electrónica) que repone el inventario.
- Si la factura tenía saldo pendiente, la nota lo descuenta (no hay dinero que mover). Si el cliente ya había pagado, lo sobrante se **reembolsa** (pago de salida desde caja/banco) o se deja como **crédito a favor** (anticipo del cliente, aplicable a otra factura desde «Anticipos de clientes»; no mueve dinero neto).
- API: `GET /api/returns/invoice/:id` y `POST /api/returns/invoice/:id` (`server/src/routes/returns.js`); prueba `server/test/returns.test.js`.
