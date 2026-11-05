import crypto from 'node:crypto';
import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { h, HttpError, round2, recalcSalesDoc, recalcPurchaseDoc } from '../lib.js';
import { isoDate, boundedNumber } from '../module-validation.js';
import { assertPeriodOpen, ensureLedger, post } from '../ledger.js';
import { auditLog } from '../audit-log.js';
import { idempotent } from '../idempotency.js';
import { resolvePermissions } from '../permissions.js';

export const openingBalances = Router();
openingBalances.use(h((req, res, next) => {
  if (req.user.role !== 'admin' || resolvePermissions(req.user).accounting !== 'write')
    throw new HttpError(403, 'Solo un administrador puede gestionar saldos iniciales.');
  next();
}));
const config = kind => kind === 'receivable'
  ? { table: 'sales_docs', lines: 'sales_doc_lines', type: 'invoice', adjustment: 'credit_note', ref: 'sales', prefix: 'SI', role: 'is_client', recalc: recalcSalesDoc }
  : { table: 'purchase_docs', lines: 'purchase_doc_lines', type: 'bill', adjustment: 'debit_note', ref: 'purchase', prefix: 'SP', role: 'is_provider', recalc: recalcPurchaseDoc };
function period(cid, date) {
  isoDate(date);
  try { assertPeriodOpen(cid, date); } catch (error) { throw new HttpError(409, error.message); }
}
function load(cid, id) {
  const b = get('SELECT * FROM opening_balance_batches WHERE company_id=? AND id=?', cid, id);
  if (!b) throw new HttpError(404, 'Lote no encontrado.');
  return b;
}
function state(b, status) {
  if (b.status !== status) throw new HttpError(409, `El lote debe estar en estado ${status}.`);
}
function accounts(cid, b) {
  const control = get('SELECT * FROM accounts WHERE company_id=? AND id=?', cid, b.control_account_id);
  const counter = get('SELECT * FROM accounts WHERE company_id=? AND id=?', cid, b.counter_account_id);
  if (!control || !counter) throw new HttpError(404, 'Cuenta no encontrada.');
  const system = get('SELECT id FROM accounts WHERE company_id=? AND system_key=?', cid, b.kind);
  if (control.id !== system?.id) throw new HttpError(400, 'La cuenta de control debe ser exactamente la cuenta del sistema.');
  if (counter.type !== 'equity') throw new HttpError(400, 'La contrapartida debe ser de patrimonio.');
}
export function createOpeningDraft(cid, userId, body) {
  if (!['receivable', 'payable'].includes(body.kind)) throw new HttpError(400, 'Tipo de lote inválido.');
  period(cid, body.cut_off_date);
  ensureLedger(cid);
  const b = { kind: body.kind, cut_off_date: body.cut_off_date,
    control_account_id: body.control_account_id ?? get('SELECT id FROM accounts WHERE company_id=? AND system_key=?', cid, body.kind)?.id,
    counter_account_id: body.counter_account_id ?? get("SELECT id FROM accounts WHERE company_id=? AND system_key='opening'", cid)?.id };
  accounts(cid, b);
  return insert('opening_balance_batches', { ...b, company_id: cid, notes: body.notes || null, created_by: userId });
}
function shape(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 5000) throw new HttpError(400, 'El lote debe contener entre 1 y 5.000 líneas.');
}
// Normalización compartida por la vista previa y la confirmación. No escribe.
function validate(cid, b) {
  const lines = JSON.parse(b.draft_lines_json), normalized = [], errors = [];
  accounts(cid, b);
  period(cid, b.cut_off_date);
  try { shape(lines); } catch (error) { errors.push({ line: 0, field: 'lines', message: error.message }); }
  const cfg = config(b.kind), seen = new Set();
  const existingReferences = new Set();
  for (const other of all("SELECT id, kind, draft_lines_json, status FROM opening_balance_batches WHERE company_id=? AND id<>? AND status<>'reversed'", cid, b.id)) {
    const docs = other.status === 'draft' ? JSON.parse(other.draft_lines_json) : all(`SELECT contact_id, source_reference FROM ${config(other.kind).table} WHERE company_id=? AND opening_batch_id=? AND related_id IS NULL`, cid, other.id);
    for (const d of docs) existingReferences.add(JSON.stringify([Number(d?.contact_id), String(d?.source_reference ?? '').trim()]));
  }
  for (const [index, raw] of lines.entries()) {
    const row = {}, check = (field, fn) => {
      try { row[field] = fn(); } catch (error) {
        if (error.status === 404 || error.statusCode === 404) throw error;
        errors.push({ line: index + 1, field, message: error.message });
      }
    };
    check('contact_id', () => {
      const contact = get('SELECT * FROM contacts WHERE company_id=? AND id=?', cid, raw?.contact_id ?? null);
      if (!contact) throw new HttpError(404, 'Contacto no encontrado.');
      if (!contact.active || !contact[cfg.role]) throw new HttpError(400, 'El contacto debe estar activo y tener el rol correcto.');
      return contact.id;
    });
    check('source_reference', () => {
      const reference = String(raw?.source_reference ?? '').trim();
      if (!reference) throw new HttpError(400, 'La referencia de origen es obligatoria.');
      if (reference.length > 100) throw new HttpError(400, 'La referencia de origen admite hasta 100 caracteres.');
      const key = JSON.stringify([row.contact_id, reference]);
      if (seen.has(key)) errors.push({ line: index + 1, field: 'source_reference', message: 'Referencia duplicada dentro del lote.' });
      seen.add(key);
      if (existingReferences.has(key)) errors.push({ line: index + 1, field: 'source_reference', message: 'La referencia ya existe para este contacto en otro lote no revertido.' });
      return reference;
    });
    check('source_date', () => {
      const date = isoDate(raw?.source_date, 'Fecha de origen');
      if (date > b.cut_off_date) throw new HttpError(400, 'La fecha de origen no puede superar la fecha de corte.');
      return date;
    });
    check('due_date', () => {
      const date = isoDate(raw?.due_date, 'Vencimiento');
      if (date < raw.source_date) throw new HttpError(400, 'El vencimiento no puede ser anterior al origen.');
      return date;
    });
    check('original_amount', () => boundedNumber(raw?.original_amount, 'Importe original', { min: 0.01 }));
    check('balance', () => {
      const balance = boundedNumber(raw?.balance, 'Saldo', { min: 0.01 });
      if (balance > row.original_amount) throw new HttpError(400, 'El saldo no puede superar el importe original.');
      return balance;
    });
    row.source_doc_type = String(raw?.source_doc_type || 'otro').trim().slice(0, 40);
    row.source_currency = raw?.source_currency ? String(raw.source_currency).trim().slice(0, 10) : null;
    for (const field of ['source_exchange_rate', 'source_amount'])
      check(field, () => raw?.[field] == null || raw[field] === '' ? null : boundedNumber(raw[field], field, { min: 0.01 }));
    normalized.push(row);
  }
  const total = round2(normalized.reduce((sum, row) => sum + (row.balance || 0), 0));
  const debitControl = b.kind === 'receivable';
  return { valid: !errors.length, errors, normalized,
    entry: { date: b.cut_off_date, lines: [
      { account: b.control_account_id, debit: debitControl ? total : 0, credit: debitControl ? 0 : total },
      { account: b.counter_account_id, debit: debitControl ? 0 : total, credit: debitControl ? total : 0 }] },
    totals: { documents: lines.length, contacts: new Set(normalized.map(r => r.contact_id)).size, total } };
}
function log(req, id, action, before, after) {
  auditLog(req.cid, { userId: req.user.id, ip: req.ip, action, entity: 'opening_balance_batch', entityId: id, before, after });
}
function document(cid, b, row, index, userId, adjustment = null) {
  const cfg = config(b.kind), { balance, ...source } = row;
  const id = insert(cfg.table, { ...source, company_id: cid, opening_batch_id: b.id,
    doc_type: adjustment ? cfg.adjustment : cfg.type, related_id: adjustment?.id || null,
    number: `${cfg.prefix}-${b.id}-${index}`, date: adjustment?.date || b.cut_off_date,
    status: adjustment ? 'closed' : 'open', subtotal: balance, total: balance, paid: 0,
    notes: adjustment?.reason || null, created_by: userId });
  insert(cfg.lines, { doc_id: id, description: `Saldo inicial · ${row.source_reference}`, quantity: 1, price: balance,
    subtotal: balance, total: balance, tax_rate: 0, tax_amount: 0 });
  post(cid, cfg.ref, id);
  return id;
}
openingBalances.get('/batches', h((req, res) => res.json(all('SELECT * FROM opening_balance_batches WHERE company_id=? ORDER BY id DESC', req.cid))));
openingBalances.get('/batches/:id', h((req, res) => {
  const b = load(req.cid, req.params.id);
  res.json({ ...b, lines: JSON.parse(b.draft_lines_json), documents: all(`SELECT * FROM ${config(b.kind).table} WHERE company_id=? AND opening_batch_id=? ORDER BY id`, req.cid, b.id) });
}));
openingBalances.post('/batches', h((req, res) => {
  const id = tx(() => createOpeningDraft(req.cid, req.user.id, req.body || {}));
  res.status(201).json(load(req.cid, id));
}));
openingBalances.put('/batches/:id/lines', h((req, res) => {
  tx(() => {
    const b = load(req.cid, req.params.id); state(b, 'draft'); shape(req.body?.lines);
    run('UPDATE opening_balance_batches SET draft_lines_json=? WHERE id=? AND company_id=?', JSON.stringify(req.body.lines), b.id, req.cid);
  });
  res.json(load(req.cid, req.params.id));
}));
openingBalances.post('/batches/:id/preview', h((req, res) => {
  const b = load(req.cid, req.params.id); state(b, 'draft');
  const { normalized, ...preview } = validate(req.cid, b); res.json(preview);
}));
openingBalances.post('/batches/:id/confirm', idempotent(), h((req, res) => {
  const result = tx(() => {
    const b = load(req.cid, req.params.id); state(b, 'draft');
    const v = validate(req.cid, b);
    const content = JSON.stringify({ lines: [...v.normalized].sort((a, z) => JSON.stringify(a).localeCompare(JSON.stringify(z))),
      date: b.cut_off_date, control: b.control_account_id, counter: b.counter_account_id });
    const hash = crypto.createHash('sha256').update(content).digest('hex');
    if (get("SELECT id FROM opening_balance_batches WHERE company_id=? AND status='confirmed' AND content_hash=?", req.cid, hash))
      throw new HttpError(409, 'Ya existe un lote confirmado con el mismo contenido.');
    if (!v.valid) throw new HttpError(400, v.errors.map(e => `Línea ${e.line}, ${e.field}: ${e.message}`).join(' '));
    v.normalized.forEach((row, i) => document(req.cid, b, row, i + 1, req.user.id));
    run("UPDATE opening_balance_batches SET status='confirmed', content_hash=?, total=?, documents=?, contacts=?, confirmed_by=?, confirmed_at=datetime('now') WHERE id=? AND company_id=?",
      hash, v.totals.total, v.totals.documents, v.totals.contacts, req.user.id, b.id, req.cid);
    const after = load(req.cid, b.id); log(req, b.id, 'confirmed', b, after); return after;
  });
  res.json(result);
}));
openingBalances.post('/batches/:id/reverse', h((req, res) => {
  tx(() => {
    const b = load(req.cid, req.params.id); state(b, 'confirmed'); period(req.cid, b.cut_off_date);
    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw new HttpError(400, 'El motivo es obligatorio.');
    const cfg = config(b.kind), docs = all(`SELECT * FROM ${cfg.table} WHERE company_id=? AND opening_batch_id=?`, req.cid, b.id);
    for (const d of docs) {
      const column = b.kind === 'receivable' ? 'sales_doc_id' : 'purchase_doc_id';
      if (d.paid > 0 || d.related_id || get(`SELECT 1 FROM advance_applications WHERE company_id=? AND ${column}=?`, req.cid, d.id)
        || get(`SELECT 1 FROM ${cfg.table} WHERE company_id=? AND related_id=?`, req.cid, d.id))
        throw new HttpError(409, 'El lote tiene cobros, pagos, anticipos o ajustes; no puede revertirse.');
    }
    for (const d of docs) { run(`UPDATE ${cfg.table} SET status='void', void_reason=? WHERE company_id=? AND id=?`, reason, req.cid, d.id); post(req.cid, cfg.ref, d.id); }
    run("UPDATE opening_balance_batches SET status='reversed', reversed_by=?, reversed_at=datetime('now'), reverse_reason=? WHERE company_id=? AND id=?", req.user.id, reason, req.cid, b.id);
    log(req, b.id, 'reversed', b, load(req.cid, b.id));
  });
  res.json(load(req.cid, req.params.id));
}));
openingBalances.post('/batches/:id/documents/:docId/adjust', h((req, res) => {
  const id = tx(() => {
    const b = load(req.cid, req.params.id); state(b, 'confirmed'); accounts(req.cid, b);
    const cfg = config(b.kind), d = get(`SELECT * FROM ${cfg.table} WHERE company_id=? AND opening_batch_id=? AND id=? AND doc_type=?`, req.cid, b.id, req.params.docId, cfg.type);
    if (!d) throw new HttpError(404, 'Documento no encontrado.');
    const amount = boundedNumber(req.body?.amount, 'Importe', { min: 0.01 }), date = isoDate(req.body?.date);
    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw new HttpError(400, 'El motivo es obligatorio.');
    if (d.status === 'void' || amount > round2(d.total - d.paid)) throw new HttpError(400, 'El ajuste supera el saldo pendiente.');
    period(req.cid, date);
    const count = get(`SELECT COUNT(*) n FROM ${cfg.table} WHERE company_id=? AND opening_batch_id=?`, req.cid, b.id).n;
    const id = document(req.cid, b, { contact_id: d.contact_id, source_reference: d.source_reference, balance: amount }, count + 1, req.user.id, { id: d.id, date, reason });
    cfg.recalc(d.id);
    log(req, b.id, 'adjusted', { document: d }, { document_id: d.id, adjustment_id: id, amount, date, reason }); return id;
  });
  res.status(201).json({ id });
}));
