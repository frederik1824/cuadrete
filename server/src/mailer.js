import nodemailer from 'nodemailer';

let mailTransportForTests = null;

export function setPlatformMailTransportForTests(send) {
  mailTransportForTests = send;
}

export async function sendPlatformMail({ to, subject, text, html }) {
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
  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const helpUrl = `${String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '')}/ayuda`;
  const bodyHtml = html || `<p>${escapeHtml(text || '').replaceAll('\n', '<br>')}</p>`;
  const footerText = `CUÁDRATE — Tu negocio al día. Un producto de DevsDesign.\n${copyright}\nAyuda: ${helpUrl}`;
  const footerHtml = `<p style="color:#5a737b;font-size:11px;border-top:1px solid #dee8ea;padding-top:10px;margin-top:20px"><b style="color:#132c35">CUÁDRATE</b> · Tu negocio al día. Un producto de DevsDesign.<br>${escapeHtml(copyright)} · <a href="${escapeHtml(helpUrl)}">Centro de ayuda</a></p>`;
  const message = { to, subject, text: `${text || ''}\n\n${footerText}`, html: `${bodyHtml}${footerHtml}` };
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
