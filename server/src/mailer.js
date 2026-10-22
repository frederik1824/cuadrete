import nodemailer from 'nodemailer';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LOGO_CID, layoutHtml, renderEmail, wrapPlainText } from './email-template.js';

const LOGO_PNG = fs.readFileSync(fileURLToPath(new URL('./assets/email-logo.png', import.meta.url)));
const logoAttachment = () => ({
  filename: 'cuadrate.png', content: LOGO_PNG, cid: LOGO_CID, contentType: 'image/png', contentDisposition: 'inline',
});

let mailTransportForTests = null;

// Error de entrega con un motivo legible para el superadministrador. El mensaje de `hint` nunca incluye credenciales;
// `detail` es la respuesta del servidor de correo (recortada) y solo se muestra en pantallas de plataforma.
export class MailDeliveryError extends Error {
  constructor(hint, detail = '') {
    super('No se pudo enviar el correo.');
    this.name = 'MailDeliveryError';
    this.status = 502;
    this.hint = hint;
    this.detail = detail;
  }

  get adminMessage() {
    return this.detail ? `${this.hint} Respuesta del servidor: ${this.detail}` : this.hint;
  }
}

const CONNECTION_CODES = ['ECONNECTION', 'ECONNREFUSED', 'ETIMEDOUT', 'ESOCKET', 'ENOTFOUND', 'EDNS', 'EHOSTUNREACH'];

export function classifyMailError(error) {
  const code = String(error?.code || '');
  const responseCode = Number(error?.responseCode || 0);
  const response = String(error?.response || error?.message || '').replace(/\s+/g, ' ').slice(0, 160);
  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534) {
    return new MailDeliveryError('El servidor de correo rechazó el usuario o la clave. '
      + 'Revisa PLATFORM_SMTP_USER y PLATFORM_SMTP_PASS (con Resend, la clave es la API key).', response);
  }
  if (CONNECTION_CODES.includes(code)) {
    return new MailDeliveryError('No se pudo conectar con el servidor de correo. '
      + 'Revisa PLATFORM_SMTP_HOST y PLATFORM_SMTP_PORT (465 usa TLS directo, 587 usa STARTTLS).', response);
  }
  if (code === 'ETLS' || /wrong version number|ssl|tls/i.test(String(error?.message || ''))) {
    return new MailDeliveryError('Falló la conexión segura (TLS) con el servidor de correo. '
      + 'Revisa que el puerto coincida: 465 usa TLS directo y 587 usa STARTTLS.', response);
  }
  if (code === 'EENVELOPE' || [550, 551, 553, 554].includes(responseCode) || /domain|verif|sender|from/i.test(response)) {
    return new MailDeliveryError('El servidor de correo rechazó el remitente o el destinatario. '
      + 'Verifica que el dominio de PLATFORM_SMTP_FROM esté verificado en tu proveedor de correo.', response);
  }
  return new MailDeliveryError('El servidor de correo no aceptó el mensaje. Revisa los logs del servidor.', response);
}

function logMailFailure(error) {
  // Sin credenciales ni direcciones: solo el tipo de fallo y la respuesta del servidor.
  console.error('[correo de plataforma] fallo de envío', JSON.stringify({
    code: error?.code || null, command: error?.command || null, responseCode: error?.responseCode || null,
    response: String(error?.response || error?.message || '').slice(0, 200),
  }));
}

export function notifyPlatformAdmins(action, req, _detail = {}) {
  const recipients = String(process.env.PLATFORM_ADMIN_EMAILS || '').split(',').map((email) => email.trim()).filter(Boolean);
  const timestamp = new Date().toISOString();
  const actor = String(req.user?.email || 'desconocido');
  for (const to of recipients) {
    sendPlatformMail({ to, subject: `Acción de plataforma: ${action}`, text: `Acción: ${action}\nFecha y hora: ${timestamp}\nActor: ${actor}` }).catch(() => {});
  }
}

export function setPlatformMailTransportForTests(send) {
  mailTransportForTests = send;
}

function failDelivery(error) {
  if (error instanceof MailDeliveryError) return error;
  logMailFailure(error);
  return classifyMailError(error);
}

export async function sendPlatformMail({ to, subject, text, html, template }) {
  if (process.env.APP_ENV === 'staging') {
    const allowlist = new Set(String(process.env.STAGING_MAIL_ALLOWLIST || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean));
    const recipients = String(to || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
    if (recipients.some((email) => !allowlist.has(email))) return { skipped: true, reason: 'destinatario_fuera_de_lista' };
  }
  const settings = {
    host: process.env.PLATFORM_SMTP_HOST,
    port: Number(process.env.PLATFORM_SMTP_PORT) || 587,
    user: process.env.PLATFORM_SMTP_USER,
    pass: process.env.PLATFORM_SMTP_PASS,
    from: process.env.PLATFORM_SMTP_FROM || process.env.PLATFORM_SMTP_USER,
  };
  const year = String(process.env.LEGAL_ANIO || new Date().getFullYear());
  const entity = String(process.env.LEGAL_ENTIDAD || 'DEVSDESIGN SRL');
  const copyright = `© ${year} ${entity}. Todos los derechos reservados.`;
  const helpUrl = `${String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '')}/ayuda`;
  const ctx = { entity, year, helpUrl };
  const footerText = `CUÁDRATE — Tu negocio al día. Un producto de DevsDesign.\n${copyright}\nAyuda: ${helpUrl}`;
  let bodyText = text; let finalHtml;
  if (template) {
    const rendered = renderEmail(template, ctx);
    finalHtml = rendered.html; bodyText = rendered.text;
  } else if (html) {
    finalHtml = layoutHtml({ preheader: String(text || '').slice(0, 110), bodyHtml: html, ...ctx });
  } else {
    finalHtml = wrapPlainText(text, ctx);
  }
  const message = { to, subject, text: `${bodyText || ''}\n\n${footerText}`, html: finalHtml, attachments: [logoAttachment()] };
  if (mailTransportForTests) { try { return await mailTransportForTests(settings, message); } catch (error) { throw failDelivery(error); } }
  if (!settings.host || !settings.from) {
    const { attachments, ...printable } = message;
    const logged = process.env.NODE_ENV === 'production' ? { to, subject, note: 'SMTP no configurado; cuerpo omitido' } : { ...printable, to, attachments: attachments.map((item) => item.filename) };
    console.info('[correo de plataforma]', JSON.stringify(logged));
    return;
  }
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    auth: settings.user ? { user: settings.user, pass: settings.pass } : undefined,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
  try {
    await transport.sendMail({ from: settings.from, ...message });
  } catch (error) {
    throw failDelivery(error);
  }
}
