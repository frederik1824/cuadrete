import { odooStatus } from '../odoo-lookup.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { registryPath, registryStatus, registryJob, reserveImport, failImport, importRegistry } from '../rnc-registry.js';
import { Router } from 'express';
import { all, get, insert, run } from '../db.js';
import { h, HttpError } from '../lib.js';
import { sendPlatformMail } from '../mailer.js';
import { audit, requirePlatformAdmin } from './auth.js';

export const platform = Router();
export const support = Router();
platform.use(requirePlatformAdmin);

platform.get('/rnc-registry', h((_req, res) => res.json({ ...registryStatus(), job: registryJob(), odoo: odooStatus() })));
platform.post('/rnc-registry/import', h(async (req, res) => {
  if (!req.is('application/octet-stream')) throw new HttpError(415, 'Sube el CSV como application/octet-stream.');
  reserveImport();
  let input;
  try {
    const configured = Number(process.env.RNC_REGISTRY_MAX_MB ?? 300);
    const maximum = (Number.isFinite(configured) && configured > 0 ? configured : 300) * 1024 * 1024;
    if (Number(req.headers['content-length']) > maximum) throw new HttpError(413, 'El archivo supera el tamaño máximo permitido.');
    const destination = registryPath();
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    input = `${destination}.${crypto.randomUUID()}.upload`;
    let size = 0;
    const counter = new Transform({ transform(chunk, _encoding, callback) {
      size += chunk.length;
      callback(size > maximum ? new HttpError(413, 'El archivo supera el tamaño máximo permitido.') : null, chunk);
    } });
    // Keep the request socket alive so a streamed oversize upload receives its 413.
    req.pipe(counter);
    const abort = () => counter.destroy(new HttpError(400, 'La carga fue interrumpida.'));
    req.once('aborted', abort); req.once('error', abort);
    try { await pipeline(counter, fs.createWriteStream(input, { flags: 'wx', mode: 0o600 })); }
    finally { req.unpipe(counter); req.removeListener('aborted', abort); req.removeListener('error', abort); req.resume(); }
    let filename = String(req.headers['x-file-name'] || 'padron.csv');
    try { filename = decodeURIComponent(filename); } catch { /* plain header */ }
    const sourceName = path.basename(filename.replaceAll('\\', '/')).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 180) || 'padron.csv';
    audit(req, 'rnc_registry.import_started', null, { rows: 0, skipped: {} });
    const state = importRegistry({ input, sourceName, importedBy: req.user.id,
      onFinished: (result) => audit(req, 'rnc_registry.import_finished', null, result) });
    res.status(202).json(state);
  } catch (error) {
    if (input) fs.rmSync(input, { force: true });
    const message = error instanceof HttpError ? error.message : 'No se pudo recibir el archivo.';
    failImport(message);
    throw new HttpError(error instanceof HttpError ? error.status : 500, message);
  }
}));


function sendMail(message) {
  sendPlatformMail(message).catch((error) => console.error('[correo de plataforma] no se pudo enviar:', error.message));
}
function pageParams(req) {
  const requestedPage = Number(req.query.page); const requestedLimit = Number(req.query.limit);
  const page = Number.isFinite(requestedPage) ? Math.max(1, Math.floor(requestedPage)) : 1;
  const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, Math.floor(requestedLimit))) : 25;
  return { page, limit, offset: (page - 1) * limit };
}
function idParam(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Identificador no válido.');
  return id;
}
function ticketDetail(id) {
  return get('SELECT t.*, c.name AS company_name, c.email AS company_email, u.email AS customer_email FROM support_tickets t JOIN companies c ON c.id=t.company_id JOIN users u ON u.id=t.user_id WHERE t.id=?', id);
}
function customerTicket(req, id) {
  const ticket = get('SELECT * FROM support_tickets WHERE id=? AND company_id=?', idParam(id), req.cid);
  if (!ticket) throw new HttpError(404, 'No se encontró el ticket.');
  return ticket;
}
function validateMessage(body) {
  const message = String(body || '').trim();
  if (!message || message.length > 5000) throw new HttpError(400, 'El mensaje debe tener entre 1 y 5 000 caracteres.');
  return message;
}
function addMessage(ticketId, authorType, userId, body) {
  const now = new Date().toISOString();
  insert('support_messages', { ticket_id: ticketId, author_type: authorType, author_user_id: userId, body, created_at: now });
  run("UPDATE support_tickets SET updated_at=?,last_message_at=?,status=CASE WHEN ?='platform' AND status='open' THEN 'in_progress' WHEN ?='customer' AND status='waiting_customer' THEN 'in_progress' ELSE status END WHERE id=?", now, now, authorType, authorType, ticketId);
}

support.get('/tickets', h((req, res) => {
  const { page, limit, offset } = pageParams(req);
  const count = get('SELECT COUNT(*) AS total FROM support_tickets WHERE company_id=?', req.cid).total;
  const tickets = all('SELECT id,subject,category,priority,status,created_at,updated_at,last_message_at FROM support_tickets WHERE company_id=? ORDER BY last_message_at DESC LIMIT ? OFFSET ?', req.cid, limit, offset);
  res.json({ tickets, page, limit, total: count });
}));
support.post('/tickets', h((req, res) => {
  const recent = get("SELECT COUNT(*) AS total FROM support_messages m JOIN support_tickets t ON t.id=m.ticket_id WHERE t.company_id=? AND julianday(m.created_at)>julianday('now','-1 hour')", req.cid).total;
  if (recent >= 20) throw new HttpError(429, 'Tu empresa alcanzó el límite de 20 mensajes por hora.');
  const subject = String(req.body?.subject || '').trim(); const body = validateMessage(req.body?.message);
  if (!subject || subject.length > 180) throw new HttpError(400, 'El asunto es obligatorio y admite hasta 180 caracteres.');
  const categories = ['general', 'facturacion', 'cuenta', 'tecnico', 'ventas'];
  const category = categories.includes(req.body?.category) ? req.body.category : 'general';
  const id = insert('support_tickets', { company_id: req.cid, user_id: req.user.id, subject, category });
  addMessage(id, 'customer', req.user.id, body);
  const email = process.env.PLATFORM_SUPPORT_EMAIL;
  if (email) sendMail({ to: email, subject: `Nuevo ticket #${id}: ${subject}`, text: `Empresa: ${req.cid}\nUsuario: ${req.user.email}\n\n${body}` });
  res.status(201).json({ ticket: ticketDetail(id), messages: all('SELECT * FROM support_messages WHERE ticket_id=? ORDER BY created_at', id) });
}));
support.get('/tickets/:id', h((req, res) => {
  const ticket = customerTicket(req, idParam(req.params.id));
  res.json({ ticket, messages: all('SELECT * FROM support_messages WHERE ticket_id=? ORDER BY created_at,id', ticket.id) });
}));
support.post('/tickets/:id/messages', h((req, res) => {
  const ticket = customerTicket(req, idParam(req.params.id));
  if (ticket.status === 'closed') throw new HttpError(400, 'Este ticket está cerrado.');
  const count = get("SELECT COUNT(*) AS total FROM support_messages m JOIN support_tickets t ON t.id=m.ticket_id WHERE t.company_id=? AND julianday(m.created_at)>julianday('now','-1 hour')", req.cid).total;
  if (count >= 20) throw new HttpError(429, 'Tu empresa alcanzó el límite de 20 mensajes por hora.');
  addMessage(ticket.id, 'customer', req.user.id, validateMessage(req.body?.body));
  res.status(201).json({ ok: true });
}));
support.post('/tickets/:id/close', h((req, res) => {
  const ticket = customerTicket(req, idParam(req.params.id));
  run("UPDATE support_tickets SET status='closed',updated_at=datetime('now') WHERE id=? AND company_id=?", ticket.id, req.cid);
  res.json({ ok: true });
}));

platform.get('/audit', h((req, res) => {
  const { page, limit, offset } = pageParams(req);
  const where = []; const params = [];
  if (req.query.action) { where.push('action=?'); params.push(String(req.query.action)); }
  if (req.query.company_id) { where.push('target_company_id=?'); params.push(idParam(req.query.company_id)); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = get(`SELECT COUNT(*) AS total FROM platform_audit ${clause}`, ...params).total;
  const rows = all(`SELECT id,actor_user_id,action,target_company_id,detail,ip,created_at FROM platform_audit ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, limit, offset).map((row) => ({ ...row, detail: JSON.parse(row.detail || '{}') }));
  res.json({ entries: rows, page, limit, total });
}));
platform.get('/support/tickets', h((req, res) => {
  const { page, limit, offset } = pageParams(req); const where = []; const params = [];
  for (const field of ['status', 'priority', 'company_id']) if (req.query[field]) { where.push(`t.${field}=?`); params.push(field === 'company_id' ? idParam(req.query[field]) : String(req.query[field])); }
  if (req.query.search) { where.push('(t.subject LIKE ? OR c.name LIKE ? OR c.email LIKE ?)'); const q = `%${String(req.query.search).slice(0, 100)}%`; params.push(q, q, q); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = get(`SELECT COUNT(*) AS total FROM support_tickets t JOIN companies c ON c.id=t.company_id ${clause}`, ...params).total;
  const tickets = all(`SELECT t.id,t.company_id,c.name AS company_name,c.email AS company_email,t.user_id,t.subject,t.category,t.priority,t.status,t.created_at,t.updated_at,t.last_message_at FROM support_tickets t JOIN companies c ON c.id=t.company_id ${clause} ORDER BY t.last_message_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  const counts = Object.fromEntries(all('SELECT status,COUNT(*) AS total FROM support_tickets GROUP BY status').map((row) => [row.status, row.total]));
  res.json({ tickets, counts, page, limit, total });
}));
platform.get('/support/tickets/:id', h((req, res) => {
  const ticket = ticketDetail(idParam(req.params.id));
  if (!ticket) throw new HttpError(404, 'No se encontró el ticket.');
  res.json({ ticket, messages: all('SELECT * FROM support_messages WHERE ticket_id=? ORDER BY created_at,id', ticket.id) });
}));
platform.post('/support/tickets/:id/messages', h((req, res) => {
  const ticket = ticketDetail(idParam(req.params.id));
  if (!ticket) throw new HttpError(404, 'No se encontró el ticket.');
  const body = validateMessage(req.body?.body);
  addMessage(ticket.id, 'platform', req.user.id, body);
  run("UPDATE support_tickets SET status='waiting_customer' WHERE id=? AND status NOT IN ('resolved','closed')", ticket.id);
  if (ticket.customer_email) sendMail({ to: ticket.customer_email, subject: `Respuesta al ticket #${ticket.id}: ${ticket.subject}`, text: body });
  audit(req, 'platform.support.replied', ticket.company_id, { ticket_id: ticket.id });
  res.status(201).json({ ok: true });
}));
platform.put('/support/tickets/:id/status', h((req, res) => {
  const ticket = ticketDetail(idParam(req.params.id));
  const allowed = ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
  if (!ticket) throw new HttpError(404, 'No se encontró el ticket.');
  if (!allowed.includes(req.body?.status)) throw new HttpError(400, 'Estado de ticket no válido.');
  run("UPDATE support_tickets SET status=?,updated_at=datetime('now') WHERE id=?", req.body.status, ticket.id);
  audit(req, 'platform.support.status_changed', ticket.company_id, { ticket_id: ticket.id, status: req.body.status });
  res.json({ ok: true });
}));
platform.put('/support/tickets/:id/priority', h((req, res) => {
  const ticket = ticketDetail(idParam(req.params.id)); const allowed = ['low', 'normal', 'high', 'urgent'];
  if (!ticket) throw new HttpError(404, 'No se encontró el ticket.');
  if (!allowed.includes(req.body?.priority)) throw new HttpError(400, 'Prioridad no válida.');
  run("UPDATE support_tickets SET priority=?,updated_at=datetime('now') WHERE id=?", req.body.priority, ticket.id);
  audit(req, 'platform.support.priority_changed', ticket.company_id, { ticket_id: ticket.id, priority: req.body.priority });
  res.json({ ok: true });
}));
