import crypto from 'node:crypto';

// Eventos de seguridad: una línea JSON por evento, que llega a los registros del contenedor para vigilarlos o alertar.
// Nunca incluye contraseñas ni correos en claro: la cuenta se identifica por una huella corta del correo.
export function securityEvent(evento, { ip, email, ...extra } = {}) {
  const cuenta = email ? crypto.createHash('sha256').update(String(email).toLowerCase()).digest('hex').slice(0, 12) : undefined;
  console.warn(JSON.stringify({ ts: new Date().toISOString(), tipo: 'seguridad', evento, ip: ip || null, cuenta, ...extra }));
}
