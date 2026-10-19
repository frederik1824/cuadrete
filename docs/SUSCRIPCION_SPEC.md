# Suscripción comercial (SaaS) — especificación de producto

Estado: **definida por el usuario el 15/10/2026**; implementación posterior al Lote de seguridad pública (`docs/SEGURIDAD_PUBLICA_SPEC.md`).

## 1. Planes

El plan lo determina el **consumo acumulado** (ver «Cambio 16/10/2026» abajo). Se aplica el tope que se alcance **primero**: cantidad de facturas **o** monto facturado (en RD$).

| Plan | Hasta (lo que ocurra primero) | Precio mensual |
|---|---|---|
| Gratis | 100 facturas **o** RD$ 500 000 | 0 |
| Básico | 1 000 facturas **o** RD$ 3 000 000 | 25 USD |
| Profesional | 2 000 facturas **o** RD$ 7 000 000 | 100 USD |
| Avanzado | RD$ 12 000 000 | 300 USD |
| Personalizado | más de RD$ 12 000 000 | a convenir: el cliente contacta a la empresa |

Supuestos por confirmar: el Avanzado no tiene tope propio de facturas (se mide solo por monto); los 300 USD y el corte de 12 000 000 salen de la interpretación del 15/10/2026. Los topes y precios viven en una **tabla de configuración** (no en el código) para poder cambiarlos sin desplegar.

## 2. Qué cuenta y cuándo

- Cuenta: **facturas de venta** y **tickets del POS** (no cotizaciones, borradores, notas de crédito/débito, conduces ni órdenes). Las **anuladas cuentan** (evita burlar el límite). El monto es el total del documento en RD$.
- ~~Ciclo mensual con reinicio~~ **Eliminado el 16/10/2026**: el conteo es **acumulado desde la fecha de registro y no se reinicia**. Los ciclos anteriores quedan en `usage_cycles` solo como historial.
- Un cambio de plan por exceso se aplica al **siguiente** cobro; no se bloquea a mitad de ciclo.

## 3. Estados y bloqueo

`prueba` / `gratis` → `activa` → `por vencer` (avisos al 80 % y 100 % del tope y recordatorio de pago) → `en gracia` (7 días) → `solo lectura`. `cancelada` también queda en solo lectura. **Nunca se borran datos** por falta de pago; al regularizar se reactiva sin pérdida. Cobro **manual** al inicio: el superadministrador registra el pago y activa el plan.

## 4. Piezas

1. Tablas: `plans`, `subscriptions` (empresa, plan, estado, ancla del ciclo, fechas), `usage_cycles` (empresa, inicio, fin, facturas, monto), `payments_saas` (pagos manuales).
2. Enganche en la emisión de facturas/tickets: incrementar el contador del ciclo y evaluar el estado; en `solo lectura` el servidor rechaza escrituras (403 con mensaje claro) salvo `/auth` y consulta.
3. Panel de **superadministrador** (separado de los administradores de cada empresa): clientes, plan, consumo, registrar pago, suspender/reactivar, ver ciclos.
4. Pantalla **Mi plan** en cada empresa: plan actual, consumo del ciclo (facturas y monto con barras), próximo corte, aviso al acercarse al tope, contacto para plan personalizado.
5. Pruebas: umbrales exactos (99/100/101 facturas, 499 999/500 000/500 001), "lo primero que ocurra", reinicio del ciclo por ancla (incluye meses cortos: ancla día 31), anuladas cuentan y NC no, estados y solo lectura, aislamiento por empresa.


## Cambio 16/10/2026: consumo acumulado, sin reinicio mensual
- Cada plan es un **tope total** de facturas **o** monto facturado (el primero que se alcance), contado desde el registro de la empresa. Gratis: 100 facturas o RD$ 500 000, y listo; igual para los demás planes con sus topes.
- Se cuentan facturas de venta y tickets POS (anuladas cuentan, borradores no), como antes.
- Al superar el tope: 7 días de gracia y luego solo lectura. Para seguir, se pasa a un plan con tope mayor (el consumo acumulado se compara contra el tope del nuevo plan).
- Implementación: `cycleForDate()` devuelve `{ start: fecha de registro, end: null, next_cycle_start: null }`; `getUsage()` suma todo desde `start`; `archiveEndedCycles()` ya no archiva nada.
- Pendiente de decisión comercial: los planes de pago se publican con «precio mensual»; con tope acumulado conviene definir qué significa el pago mensual (acceso mensual vs. paquete de consumo).
