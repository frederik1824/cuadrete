export class PaymentProviderError extends Error {
  constructor(provider) {
    super(`El proveedor ${provider} aún no está implementado.`);
    this.code = 'NOT_IMPLEMENTED';
    this.provider = provider;
  }
}

const manual = {
  id: 'manual',
  name: 'Pago manual',
  async createCheckout() {
    return { type: 'manual', instructions: 'Realiza la transferencia y reporta el pago en Mi plan.' };
  },
  async handleWebhook() {
    return { ignored: true, reason: 'El proveedor manual no recibe webhooks.' };
  },
};

function stub(id, name) {
  return {
    id,
    name,
    async createCheckout() { throw new PaymentProviderError(id); },
    async handleWebhook() { throw new PaymentProviderError(id); },
  };
}

export const paymentProviders = {
  manual,
  azul: stub('azul', 'AZUL'),
  cardnet: stub('cardnet', 'CardNET'),
  paypal: stub('paypal', 'PayPal'),
  stripe: stub('stripe', 'Stripe'),
};

export function getPaymentProvider(name = process.env.PAYMENT_PROVIDER || 'manual') {
  const provider = paymentProviders[String(name).toLowerCase()];
  if (!provider) throw new Error(`Proveedor de pago desconocido: ${name}`);
  return provider;
}
