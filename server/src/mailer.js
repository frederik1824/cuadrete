import nodemailer from 'nodemailer';
import { layoutHtml, renderEmail, wrapPlainText } from './email-template.js';

let mailTransportForTests = null;

export function setPlatformMailTransportForTests(send) {
  mailTransportForTests = send;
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
  const message = { to, subject, text: `${bodyText || ''}\n\n${footerText}`, html: finalHtml };
  if (mailTransportForTests) return mailTransportForTests(settings, message);
  if (!settings.host || !settings.from) {
    console.info('[correo de plataforma]', JSON.stringify({ ...message, to }));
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
  await transport.sendMail({ from: settings.from, ...message });
}
