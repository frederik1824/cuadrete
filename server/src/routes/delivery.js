import { Router } from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { addColumn, all, db, get, insert, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { h, HttpError, round2, today } from '../lib.js';
import { requireAdmin } from './auth.js';
import { loadDoc } from './sales.js';
import { docTitle, salesDocPdf } from '../pdf.js';
import { decryptSecret, encryptSecret } from '../secrets.js';
import { normalizeProductImage } from '../images.js';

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
const PUBLIC_LINK_ERROR = 'El enlace no es válido o no está disponible.';

function resolvePublicToken(token) {
  const value = String(token || '').replace(/\.pdf$/, '');
  if (!/^[\w-]{20,40}$/.test(value)) throw new HttpError(404, PUBLIC_LINK_ERROR);
  const row = get('SELECT id, company_id, contact_id, share_token_expires_at FROM sales_docs WHERE share_token=?', value);
  if (!row || (row.share_token_expires_at && (!Number.isFinite(Date.parse(row.share_token_expires_at)) || Date.parse(row.share_token_expires_at) <= Date.now())))
    throw new HttpError(404, PUBLIC_LINK_ERROR);
  const doc = loadDoc(row.company_id, row.id);
  if (!doc || ['draft', 'void'].includes(doc.status)) throw new HttpError(404, PUBLIC_LINK_ERROR);
  return { ...row, token: value, doc };
}
function markPublicResponse(res) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
}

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
export function limitPublicShare(req, res) {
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
publicDocs.use((_req, res, next) => { markPublicResponse(res); next(); });

publicDocs.get('/docs/:token', h(async (req, res) => {
  limitPublicShare(req, res);
  const { doc, company_id } = resolvePublicToken(req.params.token);
  sendPdf(res, doc, await salesDocPdf(company_id, doc));
}));

publicDocs.get('/portal/docs/:token', h(async (req, res) => {
  limitPublicShare(req, res);
  const resolved = resolvePublicToken(req.params.token);
  const { doc: d, company_id, id, token } = resolved;
  markPublicResponse(res);
  const company = get('SELECT name, trade_name, rnc, phone, address, city, website, logo, currency FROM companies WHERE id=?', company_id);
  const customerReports = all('SELECT amount, bank_name, reference, date, notes, status, rejection_reason, created_at, resolved_at FROM customer_payment_reports WHERE company_id=? AND doc_id=? ORDER BY id DESC LIMIT 20', company_id, id);

  res.json({
    doc: {
      doc_type: d.doc_type,
      number: d.number,
      ncf: d.number,
      date: d.date,
      due_date: d.due_date,
      status: d.status,
      subtotal: d.subtotal,
      total: d.total,
      paid: d.paid,
      balance: d.balance,
      discount: d.discount,
      notes: d.notes,
      terms: d.terms,
      lines: d.lines.map((line) => ({ item_name: line.item_name, item_reference: line.item_reference, description: line.description,
        quantity: line.quantity, unit: line.unit, price: line.price, discount_pct: line.discount_pct })),
    },
    company,
    contact: {
      name: d.contact_name,
      identification: d.contact_identification,
      id_type: d.contact_id_type,
      address: d.contact_address,
      phone: d.contact_phone,
    },
    customer_reports: customerReports,
    pdf_url: `/api/public/docs/${token}.pdf`,
  });
}));

const reportLimits = new Map();
const reportIpLimits = new Map();
const reportLimitCleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, hits] of reportLimits) { const live = hits.filter((at) => now - at < 3_600_000); if (live.length) reportLimits.set(key, live); else reportLimits.delete(key); }
  for (const [key, hits] of reportIpLimits) { const live = hits.filter((at) => now - at < 60_000); if (live.length) reportIpLimits.set(key, live); else reportIpLimits.delete(key); }
}, 60_000).unref();
void reportLimitCleanup;
publicDocs.post('/portal/docs/:token/payment-report', h(async (req, res) => {
  limitPublicShare(req, res);
  const { id, company_id, contact_id, token, doc } = resolvePublicToken(req.params.token);
  markPublicResponse(res);
  const now = Date.now();
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const ips = (reportIpLimits.get(ip) || []).filter((at) => now - at < 60_000);
  if (ips.length >= 10) throw new HttpError(429, 'Demasiados intentos. Intenta de nuevo en un minuto.');
  ips.push(now); reportIpLimits.set(ip, ips);
  const tokenHits = (reportLimits.get(token) || []).filter((at) => now - at < 3_600_000);
  if (tokenHits.length >= 20) throw new HttpError(429, 'Se alcanzó el límite de reportes por este enlace.');
  tokenHits.push(now); reportLimits.set(token, tokenHits);
  if (Number(doc.balance) <= 0) throw new HttpError(400, 'La factura ya está saldada.');
  const { amount, bank_name, reference, date, notes, receipt_img } = req.body || {};
  const ref = String(reference || '').trim(), bank = String(bank_name || '').trim(), note = String(notes || '').trim();
  if (!ref || ref.length > 60 || bank.length > 60 || note.length > 500) throw new HttpError(400, 'Referencia y banco deben tener hasta 60 caracteres; las notas, hasta 500.');
  const numAmount = Number(amount);
  if (!Number.isFinite(numAmount) || numAmount <= 0 || round2(numAmount) > Number(doc.balance) + 0.001) throw new HttpError(400, 'El monto debe ser mayor que cero y no superar el saldo pendiente.');
  const reportDate = String(date || '');
  const parsedDate = new Date(`${reportDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== reportDate || reportDate > today()) throw new HttpError(400, 'La fecha debe ser válida, en formato AAAA-MM-DD y no futura.');
  if (get("SELECT COUNT(*) n FROM customer_payment_reports WHERE company_id=? AND doc_id=? AND status='pending'", company_id, id).n >= 5) throw new HttpError(429, 'Esta factura ya tiene cinco reportes pendientes.');
  let normalizedReceipt = null;
  if (receipt_img) {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(String(receipt_img));
    if (!match) throw new HttpError(400, 'El comprobante debe ser PNG, JPG o WEBP.');
    const bytes = Buffer.from(match[2], 'base64');
    const magic = match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : match[1] === 'jpeg' ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9
        : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
    if (!magic) throw new HttpError(400, 'El comprobante no coincide con un archivo PNG, JPG o WEBP válido.');
    normalizedReceipt = (await normalizeProductImage(receipt_img)).image;
  }

  const reportId = insert('customer_payment_reports', {
    company_id, doc_id: id, contact_id,
    amount: round2(numAmount),
    bank_name: bank || null, reference: ref, date: reportDate,
    notes: note || null, receipt_img: normalizedReceipt,
    status: 'pending',
  });

  logEvent(company_id, id, 'payment_reported', `Cliente reportó pago #${ref} por RD$ ${round2(numAmount).toLocaleString('es-DO', { minimumFractionDigits: 2 })} (${bank || 'Transferencia'})`);

  res.json({ ok: true, report_id: reportId });
}));

publicDocs.get('/portal/docs/:token/statement', h(async (req, res) => {
  limitPublicShare(req, res);
  const { id, company_id, contact_id, doc } = resolvePublicToken(req.params.token);
  markPublicResponse(res);

  const todayStr = today();
  const invoices = all(`SELECT number, date, due_date, (total - paid) as balance,
    MAX(0, CAST((julianday(?) - julianday(COALESCE(NULLIF(due_date,''), date))) AS INTEGER)) as days_overdue
    FROM sales_docs
    WHERE company_id=? AND contact_id=? AND doc_type IN ('invoice', 'sales_debit_note') AND status='open'
    ORDER BY COALESCE(NULLIF(due_date,''), date) ASC LIMIT 20`, todayStr, company_id, contact_id);
  void id; void doc;

  const totalBalance = round2(get(`SELECT COALESCE(SUM(total-paid),0) balance FROM sales_docs
    WHERE company_id=? AND contact_id=? AND doc_type IN ('invoice','sales_debit_note') AND status='open'`, company_id, contact_id).balance);
  res.json({
    invoices,
    total_balance: totalBalance,
    count: invoices.length,
  });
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
  let configured = publicBase(req.cid);
  if (configured) {
    try {
      const url = new URL(configured);
      if (!['http:', 'https:'].includes(url.protocol) || (process.env.NODE_ENV === 'production' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname))) configured = '';
    } catch { configured = ''; }
  }
  const forwardedHost = req.app.get('trust proxy') ? req.get('x-forwarded-host') : '';
  const host = String(forwardedHost || req.get('host') || '');
  const proto = String(req.protocol || 'https').split(',')[0].trim();
  const safeHost = /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host) && !/[\\/\s@]/.test(host);
  const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
  const base = String(configured || (safeHost && !(process.env.NODE_ENV === 'production' && localHost) ? `${proto === 'http' ? 'http' : 'https'}://${host}` : '')).replace(/\/+$/, '');
  if (!base) throw new HttpError(500, 'Configura la URL pública de la empresa antes de compartir.');
  res.json({
    token,
    url: `${base}/f/${token}`,
    pdf_url: `${base}/api/public/docs/${token}.pdf`,
  });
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
