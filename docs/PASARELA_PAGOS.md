# Pasarela de pagos

La integración se selecciona con `PAYMENT_PROVIDER` y usa el contrato de
`server/src/payments/providers.js`:

```js
{ id, name, createCheckout(company, plan), handleWebhook(req) }
```

`manual` es el proveedor activo por defecto. Devuelve instrucciones para
transferencia y la revisión de comprobantes que se hace en Plataforma → Cobros.
AZUL, CardNET, PayPal y Stripe son adaptadores marcados `NOT_IMPLEMENTED`; no
se envían cargos ni se simula una confirmación automática.

## Datos y contratos por proveedor

- **AZUL**: credenciales de comercio, terminal, ambiente, URL de retorno y
  credencial de firma de notificaciones; confirmar formatos y mecanismos de
  firma con el adquirente antes de implementar.
- **CardNET**: identificador de comercio/terminal, claves de integración,
  ambiente, URL de retorno y secreto para validar notificaciones.
- **PayPal**: Client ID, Client Secret, Webhook ID, ambiente y moneda aceptada.
- **Stripe**: API Secret Key, Webhook Signing Secret, cuenta y monedas
  habilitadas.

Las credenciales deben residir en variables de entorno o un almacén de secretos,
nunca en `platform_settings` ni en el navegador. La selección futura también debe
definir moneda, impuestos/comisiones, reembolsos y conciliación antes de cobrar.

## Contrato de webhook

Cada adaptador debe verificar la firma sobre el cuerpo original, comprobar fecha
y audiencia cuando el proveedor las incluya y rechazar eventos repetidos. La
identidad externa del evento debe guardarse con restricción única para que la
misma notificación no registre dos pagos. Solo un evento de pago capturado y
verificado puede mapearse a `platform_payments`; debe asociar la empresa, plan,
monto, moneda, fecha y período, actualizar `subscriptions` dentro de una
transacción y dejar auditoría de plataforma. Una notificación no verificada no
debe extender `paid_until` ni regularizar una cuenta.

El flujo manual actual conserva el comprobante en `payment_reports`, requiere
revisión explícita del superadministrador y genera recibo `REC-AAAA-000001` al
aprobar. Ese recibo no es un comprobante fiscal.
