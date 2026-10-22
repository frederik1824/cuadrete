import { Router } from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { addColumn, all, db, get, insert, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { h, HttpError, round2 } from '../lib.js';
import { requireAdmin } from './auth.js';
import { loadDoc } from './sales.js';
import { docTitle, salesDocPdf } from '../pdf.js';
import { decryptSecret, encryptSecret } from '../secrets.js';

// Envío de documentos: PDF, enlace público, correo y registro de eventos
addColumn('companies', 'mail_settings', 'TEXT');
addColumn('sales_docs', 'share_token', 'TEXT');
addColumn('sales_docs', 'share_token_expires_at', 'TEXT');
db.exec(`
CREATE TABLE IF NOT EXISTS doc_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  doc_kind TEXT NOT NULL,              -- sales
  doc_id INTEGER NOT NULL,
  event TEXT NOT NULL,                 -- email, share, whatsapp
  detail TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_share ON sales_docs(share_token) WHERE share_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_doc_events ON doc_events(company_id, doc_kind, doc_id);
`);

const TYPES = ['invoice', 'quote', 'order', 'credit_note', 'remission', 'sales_debit_note'];

function salesDoc(req) {
  if (!TYPES.includes(req.params.type)) throw new HttpError(404, 'Tipo de documento no válido.');
  const d = loadDoc(req.cid, req.params.id);
  if (d.doc_type !== req.params.type) throw new HttpError(404, 'Documento no encontrado.');
  return d;
}

const fileName = (d) => `${docTitle(d)} ${d.number || d.id}.pdf`.replace(/[^\w\sáéíóúñÁÉÍÓÚÑ.-]/g, '');

function sendPdf(res, d, buf, inline = true) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(fileName(d))}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end(buf);
}

const logEvent = (cid, docId, event, detail, userId) =>
  insert('doc_events', { company_id: cid, doc_kind: 'sales', doc_id: docId, event, detail: detail || null, created_by: userId || null });

function shareToken(cid, d) {
  const configuredDays = Number(process.env.SHARE_LINK_DAYS);
  const days = Number.isInteger(configuredDays) && configuredDays > 0 ? configuredDays : 90;
  const now = Date.now();
  const expiry = new Date(now + days * 86400000).toISOString();
  // Los enlaces emitidos antes de la columna de caducidad conservan validez indefinida.
  const hasValidToken = d.share_token && (!d.share_token_expires_at || Date.parse(d.share_token_expires_at) > now);
  const token = hasValidToken ? d.share_token : crypto.randomBytes(18).toString('base64url');
  run('UPDATE sales_docs SET share_token=?, share_token_expires_at=? WHERE id=? AND company_id=?', token, expiry, d.id, cid);
  return token;
}

const publicShareHits = new Map();
const PUBLIC_SHARE_WINDOW = 60_000;
const publicShareCleanup = setInterval(() => {
  const now = Date.now();
  for (const [ip, hits] of publicShareHits) {
    const live = hits.filter((at) => now - at < PUBLIC_SHARE_WINDOW);
    if (live.length) publicShareHits.set(ip, live); else publicShareHits.delete(ip);
  }
}, PUBLIC_SHARE_WINDOW).unref();
void publicShareCleanup;
function limitPublicShare(req, res) {
  const now = Date.now();
  const key = req.ip || req.socket?.remoteAddress || 'unknown';
  const hits = (publicShareHits.get(key) || []).filter((at) => now - at < PUBLIC_SHARE_WINDOW);
  if (hits.length >= 60) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((PUBLIC_SHARE_WINDOW - (now - hits[0])) / 1000))));
    throw new HttpError(429, 'Demasiadas solicitudes. Intenta de nuevo más tarde.');
  }
  hits.push(now);
  publicShareHits.set(key, hits);
}

/** URL base pública: la configurada en correo o la del navegador que la pide. */
function publicBase(cid) {
  const s = JSON.parse(get('SELECT mail_settings FROM companies WHERE id=?', cid).mail_settings || '{}');
  return String(s.public_url || process.env.PUBLIC_URL || process.env.APP_URL || '').replace(/\/+$/, '');
}

// ---------- Rutas públicas (sin sesión) ----------
export const publicDocs = Router();

publicDocs.get('/docs/:token', h(async (req, res) => {
  limitPublicShare(req, res);
  const token = String(req.params.token).replace(/\.pdf$/, '');
  const row = /^[\w-]{20,40}$/.test(token) && get('SELECT id, company_id, share_token_expires_at FROM sales_docs WHERE share_token=?', token);
  if (!row) throw new HttpError(404, 'El enlace no es válido o fue revocado.');
  if (row.share_token_expires_at && Date.parse(row.share_token_expires_at) <= Date.now()) throw new HttpError(404, 'El enlace no es válido o fue revocado.');
  const d = loadDoc(row.company_id, row.id);
  if (d.status === 'draft') throw new HttpError(404, 'El documento no está disponible.');
  sendPdf(res, d, await salesDocPdf(row.company_id, d));
}));

// ---------- Rutas con sesión ----------
export const delivery = Router();

delivery.get('/sales/:type/:id/pdf', h(async (req, res) => {
  const d = salesDoc(req);
  sendPdf(res, d, await salesDocPdf(req.cid, d), req.query.download !== '1');
}));

export const shareSalesDocHandler = h((req, res) => {
  const d = salesDoc(req);
  if (d.status === 'draft') throw new HttpError(400, 'Emite el documento antes de compartirlo.');
  const token = shareToken(req.cid, d);
  if (req.body?.channel) logEvent(req.cid, d.id, req.body.channel === 'whatsapp' ? 'whatsapp' : 'share', req.body.to, req.user.id);
  res.json({ token, url: `${publicBase(req.cid)}/api/public/docs/${token}.pdf` });
});
delivery.post('/sales/:type/:id/share', shareSalesDocHandler);

delivery.delete('/sales/:type/:id/share', h((req, res) => {
  const d = salesDoc(req);
  run('UPDATE sales_docs SET share_token=NULL WHERE id=?', d.id);
  res.json({ ok: true });
}));

delivery.get('/sales/:type/:id/events', h((req, res) => {
  const d = salesDoc(req);
  res.json(all(
    `SELECT e.event, e.detail, e.created_at, u.name user_name FROM doc_events e LEFT JOIN users u ON u.id=e.created_by
     WHERE e.company_id=? AND e.doc_kind='sales' AND e.doc_id=? ORDER BY e.id DESC`, req.cid, d.id));
}));

// ---------- Correo ----------
const MAIL_FIELDS = ['host', 'port', 'secure', 'user', 'pass', 'from_name', 'from_email', 'reply_to', 'bcc', 'public_url'];
const REMINDER_DEFAULTS = { reminders_enabled: false, reminder_frequency_days: 3, payment_instructions: '' };

function mailSettings(cid) {
  const settings = { ...REMINDER_DEFAULTS, ...JSON.parse(get('SELECT mail_settings FROM companies WHERE id=?', cid).mail_settings || '{}') };
  settings.pass = decryptSecret(settings.pass);
  return settings;
}

const allowedSmtpPorts = new Set([25, 465, 587, 2525]);
function privateAddress(address) {
  const value = address.toLowerCase().split('%')[0];
  if (value === '::1' || value === 'localhost' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb')) return true;
  if (net.isIPv4(value)) {
    const [a, b] = value.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (net.isIPv6(value) && value.startsWith('::ffff:')) return privateAddress(value.slice(7));
  return false;
}
export async function validateSmtp(s) {
  await resolveSmtpTarget(s);
}

export async function resolveSmtpTarget(s, { lookup = dns.lookup } = {}) {
  const port = Number(s.port) || 587;
  if (!allowedSmtpPorts.has(port)) throw new HttpError(400, 'El puerto SMTP debe ser 25, 465, 587 o 2525.');
  if (process.env.NODE_ENV !== 'production' || process.env.ALLOW_PRIVATE_SMTP === '1') return { host: s.host, servername: undefined };
  const host = String(s.host || '').trim().toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) throw new HttpError(400, 'El servidor SMTP debe ser un host público válido.');
  const addresses = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!addresses.length || addresses.some(({ address }) => privateAddress(address))) throw new HttpError(400, 'El servidor SMTP no puede apuntar a una dirección privada o local.');
  return { host: addresses[0].address, servername: net.isIP(host) ? undefined : String(s.host).trim() };
}

async function transport(s) {
  if (!s.host || !s.from_email) throw new HttpError(400, 'Configura el servidor de correo en Configuración → Correo.');
  const target = await resolveSmtpTarget(s);
  return nodemailer.createTransport({
    host: target.host, port: Number(s.port) || 587, secure: !!s.secure,
    auth: s.user ? { user: s.user, pass: s.pass } : undefined,
    ...(target.servername ? { tls: { servername: target.servername } } : {}),
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
  });
}

const emails = (v) => String(v || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
const validEmail = (e) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(e);

function checkEmails(list, label) {
  for (const e of list) if (!validEmail(e)) throw new HttpError(400, `${label}: "${e}" no es un correo válido.`);
  return list;
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let mailTransportForTests = null;

export function setMailTransportForTests(transportFn) {
  mailTransportForTests = transportFn;
}

async function sendMail(s, msg) {
  try {
    const year = String(process.env.LEGAL_ANIO || new Date().getFullYear());
    const entity = String(process.env.LEGAL_ENTIDAD || 'DEVSDESIGN SRL');
    const notice = `© ${year} ${entity}. Todos los derechos reservados.`;
    const footer = `<p style="color:#64748b;font-size:11px">${esc(notice)}</p>`;
    const complete = { ...msg, text: `${msg.text || ''}\n\n${notice}`, html: `${msg.html || ''}${footer}` };
    if (mailTransportForTests) return await mailTransportForTests(s, complete);
    return await (await transport(s)).sendMail({
      from: { name: s.from_name || s.from_email, address: s.from_email },
      replyTo: s.reply_to || undefined,
      bcc: emails(s.bcc).filter(validEmail),
      ...complete,
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `No se pudo enviar el correo: ${e.message}`);
  }
}

delivery.get('/mail-settings', h((req, res) => {
  const { pass, ...rest } = mailSettings(req.cid);
  res.json({ ...rest, has_password: !!pass });
}));

delivery.put('/mail-settings', requireAdmin, h(async (req, res) => {
  const b = req.body || {};
  const cur = mailSettings(req.cid);
  const next = { ...cur };
  for (const k of MAIL_FIELDS) if (b[k] !== undefined && !(k === 'pass' && b[k] === '')) next[k] = b[k];
  if (b.reminders_enabled !== undefined) {
    if (typeof b.reminders_enabled !== 'boolean') throw new HttpError(400, 'La opción de recordatorios debe ser verdadera o falsa.');
    next.reminders_enabled = b.reminders_enabled;
  }
  if (b.reminder_frequency_days !== undefined) {
    const days = Number(b.reminder_frequency_days);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, 'La frecuencia de recordatorios debe estar entre 1 y 365 días.');
    next.reminder_frequency_days = days;
  }
  if (b.payment_instructions !== undefined) next.payment_instructions = String(b.payment_instructions).slice(0, 5000);
  if (next.from_email && !validEmail(next.from_email)) throw new HttpError(400, 'El correo remitente no es válido.');
  if (next.public_url && !/^https?:\/\/[^\s]+$/.test(next.public_url)) throw new HttpError(400, 'La URL pública debe empezar con http:// o https://');
  if (next.host) await validateSmtp(next);
  tx(() => {
    run('UPDATE companies SET mail_settings=? WHERE id=?', JSON.stringify({ ...next, pass: encryptSecret(next.pass) }), req.cid);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'updated', entity: 'mail_settings', entityId: req.cid,
      before: cur, after: next });
  });
  const { pass, ...rest } = next;
  res.json({ ...rest, has_password: !!pass });
}));

export async function processReminders(cid, { userId = null } = {}) {
  const settings = mailSettings(cid);
  if (!settings.reminders_enabled) return { ok: true, processed: 0, sent: 0, skipped: 0 };
  const company = get('SELECT name FROM companies WHERE id=?', cid);
  const invoices = all(
    `SELECT d.id, d.number, d.due_date, ROUND(d.total-d.paid,2) balance, c.name contact_name, c.email
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type='invoice' AND d.status='open' AND d.total-d.paid>0 AND d.due_date<=date('now')
     ORDER BY d.due_date, d.id`, cid);
  const accounts = all('SELECT name, bank_name, number, description FROM bank_accounts WHERE company_id=? AND active=1 ORDER BY id', cid);
  const frequency = Number.isInteger(Number(settings.reminder_frequency_days)) && Number(settings.reminder_frequency_days) > 0
    ? Number(settings.reminder_frequency_days) : REMINDER_DEFAULTS.reminder_frequency_days;
  let sent = 0, skipped = 0;
  for (const d of invoices) {
    const email = String(d.email || '').trim();
    if (!validEmail(email)) { skipped++; continue; }
    const recent = get(
      `SELECT id FROM doc_events WHERE company_id=? AND doc_kind='sales' AND doc_id=? AND event IN ('payment_reminder_pending', 'payment_reminder', 'payment_reminder_error')
       AND created_at >= datetime('now', ?) LIMIT 1`, cid, d.id, `-${frequency} days`);
    if (recent) { skipped++; continue; }

    const instructions = String(settings.payment_instructions || '').trim();
    const bankHtml = instructions
      ? `<p>${esc(instructions).replace(/\r?\n/g, '<br>')}</p>`
      : accounts.length
        ? `<ul>${accounts.map((a) => `<li><strong>${esc(a.name)}</strong>${a.bank_name ? ` · ${esc(a.bank_name)}` : ''}${a.number ? ` · Cuenta ${esc(a.number)}` : ''}${a.description ? ` · ${esc(a.description)}` : ''}</li>`).join('')}</ul>`
        : '<p>Comunícate con nosotros para recibir las instrucciones de pago.</p>';
    const balance = `RD$ ${new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(round2(d.balance))}`;
    const number = d.number || `#${d.id}`;
    const subject = `Recordatorio de pago: Factura ${number} - ${company.name}`;
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#14233a;line-height:1.6"><p>Hola ${esc(d.contact_name)},</p><p>Te recordamos que la factura <strong>${esc(number)}</strong> de ${esc(company.name)} venció el ${esc(d.due_date)} y mantiene un balance pendiente de <strong>${balance}</strong>.</p><p>Para realizar el pago, puedes utilizar estas instrucciones:</p>${bankHtml}<p>Si ya realizaste el pago, puedes ignorar este mensaje. Gracias por tu preferencia.</p><p>Saludos,<br>${esc(company.name)}</p></div>`;
    // Una reserva pending que sobreviva a una caída bloquea el reintento durante reminder_frequency_days,
    // con el mismo criterio aceptado que payment_reminder_error.
    const reservationId = logEvent(cid, d.id, 'payment_reminder_pending', `Recordatorio reservado para ${email}`, userId);
    try {
      await sendMail(settings, { to: [email], subject, text: `Hola ${d.contact_name}. La factura ${number} venció el ${d.due_date}. Balance pendiente: ${balance}. ${instructions}`, html });
      run("UPDATE doc_events SET event='payment_reminder', detail=? WHERE id=?", `Recordatorio enviado a ${email}`, reservationId);
      sent++;
    } catch (error) {
      // Un fallo de correo para un cliente no interrumpe los recordatorios restantes.
      const detail = String(error?.message || error || 'Error desconocido').slice(0, 500);
      run("UPDATE doc_events SET event='payment_reminder_error', detail=? WHERE id=?", detail, reservationId);
      skipped++;
    }
  }
  return { ok: true, processed: invoices.length, sent, skipped };
}

delivery.post('/delivery/reminders/process', h(async (req, res) => {
  res.json(await processReminders(req.cid, { userId: req.user.id }));
}));

delivery.post('/mail-settings/test', requireAdmin, h(async (req, res) => {
  const to = checkEmails(emails(req.body?.to || req.user.email), 'Para');
  await sendMail(mailSettings(req.cid), {
    to, subject: 'Prueba de correo de CUÁDRATE',
    text: 'Si recibes este mensaje, el envío de correos está configurado correctamente.',
  });
  res.json({ ok: true });
}));

export const emailSalesDocHandler = h(async (req, res) => {
  const d = salesDoc(req);
  if (d.status === 'draft') throw new HttpError(400, 'Emite el documento antes de enviarlo.');
  const b = req.body || {};
  const to = checkEmails(emails(b.to), 'Para');
  if (!to.length) throw new HttpError(400, 'Indica al menos un destinatario.');
  const cc = checkEmails(emails(b.cc), 'CC');
  const company = get('SELECT name FROM companies WHERE id=?', req.cid);
  const subject = String(b.subject || `${docTitle(d)} ${d.number || ''} de ${company.name}`).slice(0, 200);
  const message = String(b.message || '');
  const pdf = await salesDocPdf(req.cid, d);
  await sendMail(mailSettings(req.cid), {
    to, cc, subject, text: message,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#14233a;white-space:pre-wrap">${esc(message)}</div>`,
    attachments: [{ filename: fileName(d), content: pdf, contentType: 'application/pdf' }],
  });
  logEvent(req.cid, d.id, 'email', [...to, ...cc].join(', '), req.user.id);
  res.json({ ok: true });
});
delivery.post('/sales/:type/:id/email', emailSalesDocHandler);
