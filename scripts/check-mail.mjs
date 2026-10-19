#!/usr/bin/env node
import nodemailer from 'nodemailer';
const host = process.env.PLATFORM_SMTP_HOST;
const port = Number(process.env.PLATFORM_SMTP_PORT || 587);
const user = process.env.PLATFORM_SMTP_USER;
const pass = process.env.PLATFORM_SMTP_PASS;
const from = process.env.PLATFORM_SMTP_FROM || user;
const to = process.argv[2] || process.env.PLATFORM_ALERT_EMAIL;
if (!host || !from || !to) throw new Error('Configura PLATFORM_SMTP_HOST, PLATFORM_SMTP_FROM y un destinatario como argumento o PLATFORM_ALERT_EMAIL.');
if (process.env.APP_ENV === 'staging') {
  const allowlist = new Set(String(process.env.STAGING_MAIL_ALLOWLIST || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean));
  if (!allowlist.has(to.trim().toLowerCase())) throw new Error('En staging, el destinatario debe estar en STAGING_MAIL_ALLOWLIST.');
}
const transport = nodemailer.createTransport({ host, port, secure: port === 465, auth: user ? { user, pass } : undefined, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
await transport.verify();
console.log('Conexión, TLS y autenticación SMTP correctos.');
await transport.sendMail({ from, to, subject: 'Prueba de correo Devs_ERP', text: 'El envío de prueba de Devs_ERP fue recibido.' });
console.log(`Mensaje de prueba enviado a ${to}.`);
