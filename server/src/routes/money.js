import { boundedAuditPayload, derivedSnapshot, paymentSnapshot } from '../audit-snapshot.js';
import { Router } from 'express';
import { recordActivity, touchActivity } from '../analytics/events.js';
import { all, get, insert, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import {
  h, HttpError, resolveTemplate, takeNumber, recalcSalesDoc, recalcPurchaseDoc, addMovement, today, round2,
} from '../lib.js';
import { assertPeriodOpen, post } from '../ledger.js';
import { listHardCap, parsePaging, setPageHeaders, setTruncatedHeaders } from '../pagination.js';
import { idempotent } from '../idempotency.js';
import { assertCostCenterOpen } from './projects.js';

export const money = Router();

// ---------- Pagos recibidos (in) y realizados (out) ----------

function loadPayment(cid, id) {
  const p = get(
    `SELECT p.*, c.name contact_name, c.identification contact_identification, b.name account_name
     FROM payments p LEFT JOIN contacts c ON c.id=p.contact_id JOIN bank_accounts b ON b.id=p.account_id
     WHERE p.id=? AND p.company_id=?`, id, cid);
  if (!p) throw new HttpError(404, 'Pago no encontrado.');
  p.allocations = all(
    `SELECT a.*, s.number sales_number, s.total sales_total, pd.number purchase_number, pd.ncf purchase_ncf,
       pd.total purchase_total, e.name category_name
     FROM payment_allocations a LEFT JOIN sales_docs s ON s.id=a.sales_doc_id
     LEFT JOIN purchase_docs pd ON pd.id=a.purchase_doc_id LEFT JOIN expense_categories e ON e.id=a.category_id
     WHERE a.payment_id=?`, id);
  p.applications = all(`SELECT a.*, s.number sales_number, pd.number purchase_number FROM advance_applications a
    LEFT JOIN sales_docs s ON s.id=a.sales_doc_id LEFT JOIN purchase_docs pd ON pd.id=a.purchase_doc_id
    WHERE a.payment_id=? ORDER BY a.id`, id);
  if (p.kind === 'advance') {
    p.applied = round2(p.applications.reduce((sum, a) => sum + a.amount, 0));
    p.available = round2(p.amount - p.applied);
  }
  return p;
}

money.get('/payments/:direction', h((req, res) => {
  const dir = req.params.direction;
  if (!['in', 'out'].includes(dir)) throw new HttpError(404, 'Dirección inválida.');
  const { q, from, to, account_id, contact_id } = req.query;
  const fromSql = 'payments p LEFT JOIN contacts c ON c.id=p.contact_id JOIN bank_accounts b ON b.id=p.account_id';
  let whereSql = 'p.company_id=? AND p.direction=?';
  const params = [req.cid, dir];
  if (contact_id) {
    whereSql += ' AND p.contact_id=?';
    params.push(contact_id);
  }
  if (from) {
    whereSql += ' AND p.date>=?';
    params.push(from);
  }
  if (to) {
    whereSql += ' AND p.date<=?';
    params.push(to);
  }
  if (account_id) {
    whereSql += ' AND p.account_id=?';
    params.push(account_id);
  }
  if (q) {
    whereSql += ' AND (p.number LIKE ? OR c.name LIKE ?)';
    params.push(`%${q}%`, `%${q}%`);
  }
  const select = 'SELECT p.*, c.name contact_name, b.name account_name';
  const sorts = { number: 'p.number', date: 'p.date', contact_name: 'c.name', amount: 'p.amount', id: 'p.id' };
  const page = parsePaging(req.query, { sortWhitelist: sorts, defaultOrder: 'p.date DESC, p.id DESC' });
  const count = get(`SELECT COUNT(*) count FROM ${fromSql} WHERE ${whereSql}`, ...params).count;
  if (page.paged) setPageHeaders(res, count);
  else if (count > page.limit) setTruncatedHeaders(res, count, { route: '/payments/:direction', companyId: req.cid, limit: page.limit });
  const pagingParams = page.paged ? [page.limit, page.offset] : [];
  res.json(all(`${select} FROM ${fromSql} WHERE ${whereSql} ORDER BY ${page.orderBy}`, ...params, ...pagingParams));
}));

money.get('/payments/:direction/summary', h((req, res) => {
  const dir = req.params.direction;
  if (!['in', 'out'].includes(dir)) throw new HttpError(404, 'Dirección inválida.');
  const { q, from, to, account_id, contact_id } = req.query;
  const fromSql = 'payments p LEFT JOIN contacts c ON c.id=p.contact_id JOIN bank_accounts b ON b.id=p.account_id';
  let whereSql = 'p.company_id=? AND p.direction=?';
  const params = [req.cid, dir];
  if (contact_id) {
    whereSql += ' AND p.contact_id=?';
    params.push(contact_id);
  }
  if (from) {
    whereSql += ' AND p.date>=?';
    params.push(from);
  }
  if (to) {
    whereSql += ' AND p.date<=?';
    params.push(to);
  }
  if (account_id) {
    whereSql += ' AND p.account_id=?';
    params.push(account_id);
  }
  if (q) {
    whereSql += ' AND (p.number LIKE ? OR c.name LIKE ?)';
    params.push(`%${q}%`, `%${q}%`);
  }
  const summary = get(
    `SELECT COUNT(*) count, COALESCE(SUM(p.amount),0) total
     FROM ${fromSql} WHERE ${whereSql} AND p.status<>'void'`,
    ...params,
  );
  res.json(summary);
}));

money.get('/payments/:direction/:id', h((req, res) => {
  const p = loadPayment(req.cid, req.params.id);
  if (p.direction !== req.params.direction) throw new HttpError(404, 'Pago no encontrado.');
  res.json(p);
}));

money.get('/advances/:direction', h((req, res) => {
  const dir = req.params.direction;
  if (!['in', 'out'].includes(dir)) throw new HttpError(404, 'Dirección inválida.');
  const params = [req.cid, dir];
  let sql = `SELECT p.id, p.number, p.date, p.contact_id, c.name contact_name, b.name account_name, p.amount,
    COALESCE(SUM(a.amount),0) applied, p.amount-COALESCE(SUM(a.amount),0) available
    FROM payments p JOIN contacts c ON c.id=p.contact_id JOIN bank_accounts b ON b.id=p.account_id
    LEFT JOIN advance_applications a ON a.payment_id=p.id
    WHERE p.company_id=? AND p.direction=? AND p.kind='advance' AND p.status<>'void'`;
  if (req.query.contact_id) { sql += ' AND p.contact_id=?'; params.push(req.query.contact_id); }
  sql += ' GROUP BY p.id';
  if (req.query.open === '1') sql += ' HAVING available>0.005';
  const cap = listHardCap();
  const total = get(`SELECT COUNT(*) count FROM (${sql})`, ...params).count;
  const rows = all(sql + ' ORDER BY p.date DESC, p.id DESC LIMIT ?', ...params, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/advances/:direction', companyId: req.cid, limit: cap });
  res.json(rows);
}));

money.post('/advances/:direction/:paymentId/apply', h((req, res) => {
  const pid = tx(() => {
    const dir = req.params.direction;
    const p = get("SELECT * FROM payments WHERE id=? AND company_id=? AND direction=? AND kind='advance' AND status<>'void'",
      req.params.paymentId, req.cid, dir);
    if (!p) throw new HttpError(404, 'Anticipo no encontrado.');
    const allocations = (req.body?.allocations || []).filter((a) => Number(a.amount) > 0);
    if (!allocations.length) throw new HttpError(400, 'Indica al menos un documento para aplicar.');
    const used = get('SELECT COALESCE(SUM(amount),0) v FROM advance_applications WHERE payment_id=?', p.id).v;
    let available = round2(p.amount - used);
    for (const item of allocations) {
      const amount = round2(item.amount);
      const d = dir === 'in'
        ? get("SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type IN ('invoice','sales_debit_note')", item.doc_id, req.cid)
        : get("SELECT * FROM purchase_docs WHERE id=? AND company_id=? AND doc_type='bill'", item.doc_id, req.cid);
      if (!d || d.status !== 'open' || d.contact_id !== p.contact_id)
        throw new HttpError(400, 'El documento debe estar abierto y pertenecer al cliente o proveedor del anticipo.');
      if (amount > available + 0.005 || amount > round2(d.total - d.paid) + 0.005)
        throw new HttpError(400, 'El monto excede el disponible del anticipo o el saldo del documento.');
      const appId = insert('advance_applications', { company_id: req.cid, payment_id: p.id,
        [dir === 'in' ? 'sales_doc_id' : 'purchase_doc_id']: d.id, amount, date: req.body?.date || today(), created_by: req.user.id });
      available = round2(available - amount);
      if (dir === 'in') recalcSalesDoc(d.id); else recalcPurchaseDoc(d.id);
      post(req.cid, 'advance_application', appId);
      auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'applied', entity: 'advance_application', entityId: appId,
        after: { payment_id: p.id, document_id: d.id, amount } });
    }
    return p.id;
  });
  res.status(201).json(loadPayment(req.cid, pid));
}));

money.delete('/advances/applications/:id', h((req, res) => {
  tx(() => {
    const a = get('SELECT * FROM advance_applications WHERE id=? AND company_id=?', req.params.id, req.cid);
    if (!a) throw new HttpError(404, 'Aplicación de anticipo no encontrada.');
    const auditBefore = boundedAuditPayload({ ...a, derived: derivedSnapshot(req.cid, [{ refType: 'advance_application', refId: a.id }]) });
    run('DELETE FROM advance_applications WHERE id=?', a.id);
    run("DELETE FROM journal_entries WHERE company_id=? AND ref_type='advance_application' AND ref_id=?", req.cid, a.id);
    if (a.sales_doc_id) recalcSalesDoc(a.sales_doc_id);
    if (a.purchase_doc_id) recalcPurchaseDoc(a.purchase_doc_id);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'unapplied', entity: 'advance_application', entityId: a.id,
      before: auditBefore });
  });
  res.json({ ok: true });
}));

/**
 * body: { contact_id, account_id, date, method, notes,
 *         allocations: [{ doc_id, amount }] | [{ category_id, amount, description }] }
 */
/** Crea un pago (in/out). Reutilizado por gastos menores y pagos recurrentes. */
export function createPayment(cid, userId, dir, b) {
  if (!['in', 'out'].includes(dir)) throw new HttpError(404, 'Dirección inválida.');
  return tx(() => {
    if (b.advance) {
      if (!b.account_id) throw new HttpError(400, 'Selecciona la cuenta bancaria o caja del pago.');
      const account = get('SELECT * FROM bank_accounts WHERE id=? AND company_id=?', b.account_id, cid);
      const contact = get('SELECT * FROM contacts WHERE id=? AND company_id=?', b.contact_id, cid);
      const amount = round2(b.amount);
      if (!account) throw new HttpError(400, 'Selecciona la cuenta bancaria o caja del pago.');
      if (!contact || (dir === 'in' ? !contact.is_client : !contact.is_provider))
        throw new HttpError(400, dir === 'in' ? 'Selecciona un cliente.' : 'Selecciona un proveedor.');
      if (!(amount > 0)) throw new HttpError(400, 'El monto debe ser mayor que cero.');
      if ((b.allocations || []).length) throw new HttpError(400, 'Un anticipo se registra sin asignaciones.');
      const date = b.date || today();
      assertPeriodOpen(cid, date);
      const template = resolveTemplate(cid, dir === 'in' ? 'payment_in' : 'payment_out');
      const number = takeNumber(cid, template, date);
      const id = insert('payments', { company_id: cid, direction: dir, number, contact_id: contact.id,
        account_id: account.id, date, method: b.method || 'cash', amount, notes: b.notes || null,
        created_by: userId, kind: 'advance', shift_id: b.shift_id || null });
      insert('bank_transactions', { company_id: cid, account_id: account.id, date, amount: dir === 'in' ? amount : -amount,
        description: `${dir === 'in' ? 'Anticipo recibido' : 'Anticipo a proveedor'} ${number} - ${contact.name}`,
        ref_type: dir === 'in' ? 'payment_in' : 'payment_out', ref_id: id });
      post(cid, 'payment', id);
      auditLog(cid, { userId, action: 'created', entity: 'advance', entityId: id,
        after: get('SELECT id,direction,number,contact_id,date,amount,status,kind FROM payments WHERE id=? AND company_id=?', id, cid) });
      touchActivity(cid, 'payments', { significant: true, countOp: !b.shift_id && !b.skipAnalyticsCount });
      recordActivity(cid, 'first_payment', { module: 'payments', userId, dedupeKey: 'milestone:first_payment' });
      return id;
    }
    if (!b.account_id) throw new HttpError(400, 'Selecciona la cuenta bancaria o caja del pago.');
    const account = get('SELECT * FROM bank_accounts WHERE id=? AND company_id=?', b.account_id, cid);
    if (!account) throw new HttpError(400, 'Selecciona la cuenta bancaria o caja del pago.');
    const contact = b.contact_id ? get('SELECT * FROM contacts WHERE id=? AND company_id=?', b.contact_id, cid) : null;
    const allocs = (b.allocations || []).filter((a) => Number(a.amount) > 0);
    if (!allocs.length) throw new HttpError(400, 'Indica el monto a pagar en al menos un documento o categoría.');
    const date = b.date || today();
    assertPeriodOpen(cid, date);
    const docTable = dir === 'in' ? 'sales_docs' : 'purchase_docs';
    const docTypes = dir === 'in' ? ['invoice', 'sales_debit_note'] : ['bill', 'minor_expense'];
    const assignedByDoc = new Map();
    const refundsByNote = new Map();
    let total = 0;
    const rows = allocs.map((a) => {
      const amount = round2(a.amount);
      total += amount;
      if (a.doc_id) {
        const d = get(`SELECT * FROM ${docTable} WHERE id=? AND company_id=?`, a.doc_id, cid);
        if (!d || !docTypes.includes(d.doc_type) || d.status !== 'open') throw new HttpError(400, `El documento ${d?.number || ''} no está pendiente de pago.`);
        if (contact && d.contact_id !== contact.id) throw new HttpError(400, 'Los documentos deben ser del contacto seleccionado.');
        const allocated = round2((assignedByDoc.get(d.id) || 0) + amount);
        if (allocated > round2(d.total - d.paid) + 0.005)
          throw new HttpError(400, `El monto asignado al documento ${d.number} excede su saldo pendiente.`);
        assignedByDoc.set(d.id, allocated);
        return { [dir === 'in' ? 'sales_doc_id' : 'purchase_doc_id']: d.id, amount };
      }
      if (dir === 'out' && a.refund_doc_id) {
        const d = get("SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type='credit_note'", a.refund_doc_id, cid);
        if (!d || d.status === 'void' || !d.related_id) throw new HttpError(400, 'Nota de crédito inválida.');
        if (contact && d.contact_id !== contact.id) throw new HttpError(400, 'La nota de crédito debe pertenecer al contacto seleccionado.');
        const related = get("SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type IN ('invoice','sales_debit_note')", d.related_id, cid);
        if (!related) throw new HttpError(400, 'Nota de crédito inválida.');
        recalcSalesDoc(related.id);
        const recalculatedRelated = get('SELECT total, paid FROM sales_docs WHERE id=? AND company_id=?', related.id, cid);
        const refunded = get(`SELECT COALESCE(SUM(a.amount),0) amount FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
          WHERE a.sales_doc_id=? AND p.company_id=? AND p.direction='out' AND p.status<>'void'`, d.id, cid).amount;
        const accumulated = round2((refundsByNote.get(d.id) || 0) + amount);
        const availableCredit = Math.max(0, round2(recalculatedRelated.paid - recalculatedRelated.total));
        if (round2(refunded + accumulated) > d.total + 0.005 || round2(refunded + accumulated) > availableCredit + 0.005)
          throw new HttpError(400, 'El monto reembolsado excede el total de la nota de crédito o el crédito disponible de la factura.');
        refundsByNote.set(d.id, accumulated);
        return { sales_doc_id: d.id, amount };
      }
      if (dir === 'out' && a.category_id) {
        if (!get('SELECT 1 FROM expense_categories WHERE id=? AND company_id=?', a.category_id, cid))
          throw new HttpError(400, 'Categoría de gasto inválida.');
        return { category_id: a.category_id, description: a.description || null, amount };
      }
      if (dir === 'in' && a.description) return { description: a.description, amount };
      throw new HttpError(400, 'Cada línea del pago debe asociarse a un documento o categoría.');
    });
    total = round2(total);
    if (b.cost_center_id && !get('SELECT 1 FROM cost_centers WHERE id=? AND company_id=?', b.cost_center_id, cid))
      throw new HttpError(400, 'Centro de costo inválido.');
    assertCostCenterOpen(cid, b.cost_center_id);
    const template = resolveTemplate(cid, dir === 'in' ? 'payment_in' : 'payment_out');
    const number = takeNumber(cid, template, date);
    const pid = insert('payments', {
      company_id: cid, direction: dir, number, contact_id: contact?.id || null, account_id: account.id, date,
      method: b.method || 'cash', amount: total, notes: b.notes || null, created_by: userId,
      cost_center_id: b.cost_center_id || null, recurring_id: b.recurring_id || null,
      shift_id: b.shift_id || null,
    });
    for (const r of rows) insert('payment_allocations', { ...r, payment_id: pid });
    insert('bank_transactions', {
      company_id: cid, account_id: account.id, date, amount: dir === 'in' ? total : -total,
      description: `${dir === 'in' ? 'Pago recibido' : 'Pago'} ${number}${contact ? ' - ' + contact.name : ''}`,
      ref_type: dir === 'in' ? 'payment_in' : 'payment_out', ref_id: pid,
    });
    for (const r of rows) {
      if (r.sales_doc_id) recalcSalesDoc(r.sales_doc_id);
      if (r.purchase_doc_id) recalcPurchaseDoc(r.purchase_doc_id);
    }
    post(cid, 'payment', pid);
    auditLog(cid, { userId, action: 'created', entity: 'payment', entityId: pid,
      after: get('SELECT id,direction,number,contact_id,date,amount,status FROM payments WHERE id=? AND company_id=?', pid, cid) });
    touchActivity(cid, 'payments', { significant: true, countOp: !b.shift_id && !b.skipAnalyticsCount });
    recordActivity(cid, 'first_payment', { module: 'payments', userId, dedupeKey: 'milestone:first_payment' });
    return pid;
  });
}

money.post('/payments/:direction', idempotent(), h((req, res) => {
  const id = createPayment(req.cid, req.user.id, req.params.direction, req.body || {});
  res.status(201).json(loadPayment(req.cid, id));
}));

money.post('/payments/:direction/:id/void', h((req, res) => {
  tx(() => {
    const p = get('SELECT * FROM payments WHERE id=? AND company_id=?', req.params.id, req.cid);
    if (!p) throw new HttpError(404, 'Pago no encontrado.');
    if (p.status === 'void') throw new HttpError(400, 'El pago ya está anulado.');
    assertPeriodOpen(req.cid, p.date);
    if (p.kind === 'advance' && get('SELECT 1 FROM advance_applications WHERE payment_id=?', p.id))
      throw new HttpError(400, 'Deshaz las aplicaciones del anticipo antes de anularlo.');
    const auditBefore = boundedAuditPayload(paymentSnapshot(req.cid, p.id));
    run(`UPDATE payments SET status='void' WHERE id=?`, p.id);
    run(`DELETE FROM bank_transactions WHERE ref_type=? AND ref_id=?`, p.direction === 'in' ? 'payment_in' : 'payment_out', p.id);
    for (const a of all('SELECT * FROM payment_allocations WHERE payment_id=?', p.id)) {
      if (a.sales_doc_id) recalcSalesDoc(a.sales_doc_id);
      if (a.purchase_doc_id) recalcPurchaseDoc(a.purchase_doc_id);
    }
    post(req.cid, 'payment', p.id);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'voided', entity: p.kind === 'advance' ? 'advance' : 'payment', entityId: p.id,
      before: auditBefore,
      after: boundedAuditPayload(paymentSnapshot(req.cid, p.id)) });
  });
  res.json(loadPayment(req.cid, req.params.id));
}));

// ---------- Bancos ----------

function csvCells(line, delimiter) {
  const cells = []; let value = ''; let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"' && quoted) { value += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === delimiter && !quoted) { cells.push(value.trim()); value = ''; }
    else value += ch;
  }
  cells.push(value.trim());
  return cells;
}

function statementDate(value) {
  const s = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

function statementAmount(value) {
  let s = String(value || '').replace(/[^\d,.-]/g, '');
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (s.includes(',')) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? round2(n) : null;
}

money.post('/bank-accounts/:id/statement', h((req, res) => {
  const acc = get('SELECT * FROM bank_accounts WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!acc) throw new HttpError(404, 'Cuenta no encontrada.');
  const csv = typeof req.body === 'string' ? req.body : req.body?.csv || req.body?.text || req.body?.statement;
  if (typeof csv !== 'string' || !csv.trim()) throw new HttpError(400, 'Envía el contenido CSV del extracto.');
  const raw = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((x) => x.trim());
  if (raw.length < 2) throw new HttpError(400, 'El CSV debe incluir encabezados y al menos una línea.');
  const delimiter = [',', ';', '\t'].sort((a, b) => csvCells(raw[0], b).length - csvCells(raw[0], a).length)[0];
  const header = csvCells(raw.shift(), delimiter).map((x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  const dateCol = header.findIndex((x) => x.includes('fecha'));
  const descCol = header.findIndex((x) => x.includes('referencia') || x.includes('descripcion') || x.includes('concepto'));
  const amountCol = header.findIndex((x) => x.includes('monto') || x.includes('importe') || x.includes('amount'));
  if (dateCol < 0 || descCol < 0 || amountCol < 0) throw new HttpError(400, 'El CSV debe incluir Fecha, Referencia/Descripción y Monto.');
  const lines = raw.map((row, index) => {
    const c = csvCells(row, delimiter);
    const date = statementDate(c[dateCol]); const amount = statementAmount(c[amountCol]);
    if (!date || amount === null) throw new HttpError(400, `La línea ${index + 2} tiene una fecha o monto inválido.`);
    return { date, description: c[descCol] || '', amount, matched_id: null, matched_transaction: null };
  });
  const used = new Set();
  for (const line of lines) {
    const d = new Date(`${line.date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 3); const from = d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 6); const to = d.toISOString().slice(0, 10);
    const candidates = all(`SELECT * FROM bank_transactions WHERE company_id=? AND account_id=? AND reconciled=0 AND amount BETWEEN ? AND ? AND date BETWEEN ? AND ? ORDER BY date, id`,
      req.cid, acc.id, line.amount - 0.005, line.amount + 0.005, from, to).filter((t) => !used.has(t.id));
    candidates.sort((a, b) => Math.abs(new Date(`${a.date}T00:00:00Z`) - new Date(`${line.date}T00:00:00Z`)) - Math.abs(new Date(`${b.date}T00:00:00Z`) - new Date(`${line.date}T00:00:00Z`)));
    if (candidates.length) {
      line.matched_id = candidates[0].id;
      line.matched_transaction = candidates[0];
      used.add(candidates[0].id);
    }
  }
  res.json({ account_id: acc.id, lines });
}));

money.post('/bank-accounts/:id/reconcile-batch', h((req, res) => {
  const acc = get('SELECT * FROM bank_accounts WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!acc) throw new HttpError(404, 'Cuenta no encontrada.');
  const ids = req.body?.transaction_ids;
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => !Number.isInteger(Number(id)) || Number(id) < 1))
    throw new HttpError(400, 'Indica las transacciones que deseas conciliar.');
  const unique = [...new Set(ids.map(Number))];
  const updated = tx(() => {
    for (const id of unique) {
      if (!get('SELECT 1 FROM bank_transactions WHERE id=? AND company_id=? AND account_id=?', id, req.cid, acc.id))
        throw new HttpError(400, 'Una transacción no pertenece a esta cuenta.');
    }
    for (const id of unique) run('UPDATE bank_transactions SET reconciled=1 WHERE id=? AND company_id=? AND account_id=?', id, req.cid, acc.id);
    return all(`SELECT * FROM bank_transactions WHERE company_id=? AND account_id=? AND id IN (${unique.map(() => '?').join(',')}) ORDER BY date, id`, req.cid, acc.id, ...unique);
  });
  res.json({ ok: true, reconciled: updated.length, transactions: updated });
}));

money.get('/bank-accounts/:id/transactions', h((req, res) => {
  const acc = get('SELECT * FROM bank_accounts WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!acc) throw new HttpError(404, 'Cuenta no encontrada.');
  const cap = listHardCap();
  const total = get('SELECT COUNT(*) count FROM bank_transactions WHERE company_id=? AND account_id=?', req.cid, acc.id).count;
  const rows = all('SELECT * FROM bank_transactions WHERE account_id=? ORDER BY date, id', acc.id);
  let bal = acc.initial_balance;
  for (const r of rows) { bal = round2(bal + r.amount); r.balance = bal; }
  const transactions = rows.reverse();
  if (total > cap) setTruncatedHeaders(res, total, { route: '/bank-accounts/:id/transactions', companyId: req.cid, limit: cap });
  res.json({ account: { ...acc, balance: bal }, transactions: transactions.slice(0, cap) });
}));

/** Movimiento manual: depósito, retiro o transferencia entre cuentas. */
money.post('/bank-transactions', h((req, res) => {
  const { kind, account_id, to_account_id, amount, date, description, counter_account_id } = req.body || {};
  const amt = round2(amount);
  if (!(amt > 0)) throw new HttpError(400, 'El monto debe ser mayor que cero.');
  const acc = get('SELECT * FROM bank_accounts WHERE id=? AND company_id=?', account_id, req.cid);
  if (!acc) throw new HttpError(400, 'Cuenta inválida.');
  const d = date || today();
  tx(() => {
    if (kind === 'transfer') {
      const to = get('SELECT * FROM bank_accounts WHERE id=? AND company_id=?', to_account_id, req.cid);
      if (!to || to.id === acc.id) throw new HttpError(400, 'Selecciona una cuenta destino distinta.');
      const ref = insert('bank_transactions', {
        company_id: req.cid, account_id: acc.id, date: d, amount: -amt, ref_type: 'transfer',
        description: description || `Transferencia a ${to.name}`,
      });
      insert('bank_transactions', {
        company_id: req.cid, account_id: to.id, date: d, amount: amt, ref_type: 'transfer', ref_id: ref,
        description: description || `Transferencia desde ${acc.name}`,
      });
      run('UPDATE bank_transactions SET ref_id=? WHERE id=?', ref, ref);
      post(req.cid, 'bank_tx', ref);
    } else {
      if (counter_account_id && !get('SELECT 1 FROM accounts WHERE id=? AND company_id=? AND is_group=0', counter_account_id, req.cid))
        throw new HttpError(400, 'Cuenta contable inválida.');
      const tid = insert('bank_transactions', {
        company_id: req.cid, account_id: acc.id, date: d, amount: kind === 'withdrawal' ? -amt : amt, ref_type: 'manual',
        description: description || (kind === 'withdrawal' ? 'Retiro' : 'Depósito'), counter_account_id: counter_account_id || null,
      });
      post(req.cid, 'bank_tx', tid);
    }
  });
  res.status(201).json({ ok: true });
}));

money.post('/bank-transactions/:id/reconcile', h((req, res) => {
  const transaction = get('SELECT * FROM bank_transactions WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!transaction) throw new HttpError(404, 'Movimiento no encontrado.');
  run('UPDATE bank_transactions SET reconciled = 1 - reconciled WHERE id=? AND company_id=?', transaction.id, req.cid);
  res.json(get('SELECT * FROM bank_transactions WHERE id=? AND company_id=?', transaction.id, req.cid));
}));

money.delete('/bank-transactions/:id', h((req, res) => {
  const t = get('SELECT * FROM bank_transactions WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!t) throw new HttpError(404, 'Movimiento no encontrado.');
  assertPeriodOpen(req.cid, t.date);
  if (t.ref_type !== 'manual' && t.ref_type !== 'transfer')
    throw new HttpError(400, 'Este movimiento proviene de un pago; anula el pago para revertirlo.');
  tx(() => {
    const auditBefore = boundedAuditPayload({ ...t, bank_transactions: t.ref_type === 'transfer'
      ? all("SELECT * FROM bank_transactions WHERE company_id=? AND ref_type='transfer' AND ref_id=? ORDER BY id", req.cid, t.ref_id) : [t],
      derived: derivedSnapshot(req.cid, [{ refType: 'bank_tx', refId: t.ref_type === 'transfer' ? t.ref_id : t.id }]) });
    if (t.ref_type === 'transfer') run(`DELETE FROM bank_transactions WHERE company_id=? AND ref_type='transfer' AND ref_id=?`, req.cid, t.ref_id);
    else run('DELETE FROM bank_transactions WHERE id=?', t.id);
    post(req.cid, 'bank_tx', t.ref_type === 'transfer' ? t.ref_id : t.id);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'deleted', entity: 'bank_transaction', entityId: t.id, before: auditBefore });
  });
  res.json({ ok: true });
}));

// ---------- Inventario ----------

money.get('/inventory/movements', h((req, res) => {
  const { item_id } = req.query;
  let sql = `SELECT m.*, i.name item_name, i.reference, w.name warehouse_name FROM inventory_movements m JOIN items i ON i.id=m.item_id LEFT JOIN warehouses w ON w.id=m.warehouse_id WHERE m.company_id=?`;
  const p = [req.cid];
  if (item_id) { sql += ' AND m.item_id=?'; p.push(item_id); }
  const cap = listHardCap();
  const total = get(`SELECT COUNT(*) count FROM inventory_movements m WHERE m.company_id=?${item_id ? ' AND m.item_id=?' : ''}`, ...p).count;
  const rows = all(sql + ' ORDER BY m.date DESC, m.id DESC LIMIT ?', ...p, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/inventory/movements', companyId: req.cid, limit: cap });
  res.json(rows);
}));

/** Ajuste de inventario: lines [{ item_id, quantity (+/-), unit_cost }] */
money.post('/inventory/adjustments', h((req, res) => {
  const { date, note, lines, warehouse_id } = req.body || {};
  if (!Array.isArray(lines) || !lines.length) throw new HttpError(400, 'Agrega al menos un ítem al ajuste.');
  if (warehouse_id && !get('SELECT 1 FROM warehouses WHERE id=? AND company_id=?', warehouse_id, req.cid)) throw new HttpError(400, 'Almacén inválido.');
  tx(() => {
    const ref = Date.now();
    for (const l of lines) {
      const q = Number(l.quantity);
      if (!q) continue;
      const item = get('SELECT * FROM items WHERE id=? AND company_id=?', l.item_id, req.cid);
      if (!item || item.type !== 'product' || !item.track_inventory) throw new HttpError(400, 'Solo puedes ajustar productos inventariables.');
      addMovement(req.cid, {
        item_id: item.id, date: date || today(), quantity: q, unit_cost: Number(l.unit_cost) || item.cost,
        ref_type: 'adjustment', ref_id: ref, note: note || 'Ajuste de inventario', warehouse_id: warehouse_id || undefined,
      });
    }
    post(req.cid, 'adjustment', ref);
  });
  res.status(201).json({ ok: true });
}));
