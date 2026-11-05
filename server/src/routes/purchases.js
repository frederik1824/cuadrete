import { boundedAuditPayload, docSnapshot, derivedSnapshot, paymentSnapshot } from '../audit-snapshot.js';
import { Router } from 'express';
import { assertCostCenterOpen, projectLineKeysFor } from './projects.js';
import { all, get, insert, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import {
  h, HttpError, computeLines, resolveTemplate, takeNumber, addMovement, removeMovements,
  recalcPurchaseDoc, today, addDays, round2, resolveRetentions, saveRetentions, lineTaxes,
} from '../lib.js';
import { assertPeriodOpen, post } from '../ledger.js';
import { defaultWarehouse } from '../db.js';
import { createPayment } from './money.js';
import { parsePaging, setPageHeaders, setTruncatedHeaders } from '../pagination.js';
import { idempotent } from '../idempotency.js';
import { recordActivity, touchActivity } from '../analytics/events.js';

export const purchases = Router();

const TYPES = ['bill', 'purchase_order', 'debit_note', 'minor_expense'];
const checkType = (t) => {
  if (!TYPES.includes(t)) throw new HttpError(404, 'Tipo de documento no válido.');
  return t;
};
const SORTS = { number: 'd.number', date: 'd.date', due_date: 'd.due_date', contact_name: 'c.name', total: 'd.total', balance: '(d.total-d.paid)', id: 'd.id' };
const NCF_RE = /^(B\d{2}\d{8}|E\d{2}\d{10})$/;

function loadDoc(cid, id) {
  const d = get(
    `SELECT d.*, c.name contact_name, c.identification contact_identification, c.id_type contact_id_type,
       c.address contact_address, c.phone contact_phone, c.email contact_email, r.number related_number, r.ncf related_ncf
       , w.name warehouse_name, cc.name cost_center_name
     FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id LEFT JOIN purchase_docs r ON r.id=d.related_id
     LEFT JOIN warehouses w ON w.id=d.warehouse_id LEFT JOIN cost_centers cc ON cc.id=d.cost_center_id
     WHERE d.id=? AND d.company_id=?`, id, cid);
  if (!d) throw new HttpError(404, 'Documento no encontrado.');
  d.lines = all(
    `SELECT l.*, i.name item_name, i.reference item_reference, e.name category_name FROM purchase_doc_lines l
     LEFT JOIN items i ON i.id=l.item_id LEFT JOIN expense_categories e ON e.id=l.category_id WHERE l.doc_id=? ORDER BY l.id`, id);
  d.payments = all(
    `SELECT p.id, p.number, p.date, p.method, p.status, a.amount, b.name account_name FROM payment_allocations a
     JOIN payments p ON p.id=a.payment_id JOIN bank_accounts b ON b.id=p.account_id
     WHERE a.purchase_doc_id=? ORDER BY p.date`, id);
  d.payments.push(...all(`SELECT p.id, a.id application_id, p.number, a.date, 'advance' kind, p.method, p.status, a.amount, b.name account_name
    FROM advance_applications a JOIN payments p ON p.id=a.payment_id JOIN bank_accounts b ON b.id=p.account_id
    WHERE a.purchase_doc_id=? ORDER BY a.date`, id));
  d.debit_notes = all(
    `SELECT id, number, date, total, status FROM purchase_docs WHERE related_id=? AND doc_type='debit_note' ORDER BY date`, id);
  d.balance = round2(d.total - d.paid);
  d.retentions = all(`SELECT * FROM doc_retentions WHERE doc_kind='purchase' AND doc_id=?`, id);
  return d;
}

purchases.get('/:type/summary', h((req, res) => {
  const type = checkType(req.params.type);
  const { q, status, contact_id, from, to } = req.query;
  let where = 'd.company_id=? AND d.doc_type=?';
  const p = [req.cid, type];
  if (status === 'overdue') { where += " AND d.status='open' AND d.due_date < ?"; p.push(today()); }
  else if (status) { where += ' AND d.status=?'; p.push(status); }
  if (contact_id) { where += ' AND d.contact_id=?'; p.push(contact_id); }
  if (from) { where += ' AND d.date>=?'; p.push(from); }
  if (to) { where += ' AND d.date<=?'; p.push(to); }
  // Los totales no cuentan documentos anulados (igual que las tarjetas anteriores), salvo al filtrar por anuladas
  if (status !== 'void') where += " AND d.status<>'void'";
  if (q) { where += ' AND (d.number LIKE ? OR d.ncf LIKE ? OR c.name LIKE ?)'; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const row = get(`SELECT COUNT(*) count, COALESCE(SUM(d.total),0) total, COALESCE(SUM(d.paid),0) paid,
    COALESCE(SUM(d.total-d.paid),0) balance,
    SUM(CASE WHEN d.status='open' AND d.due_date < ? THEN 1 ELSE 0 END) overdue_count,
    COALESCE(SUM(CASE WHEN d.status='open' AND d.due_date < ? THEN d.total-d.paid ELSE 0 END),0) overdue_balance,
    SUM(CASE WHEN d.status='open' THEN 1 ELSE 0 END) open_count,
    SUM(CASE WHEN d.status='closed' THEN 1 ELSE 0 END) closed_count
    FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id WHERE ${where}`, today(), today(), ...p);
  res.json(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v || 0])));
}));

purchases.get('/:type', h((req, res) => {
  const type = checkType(req.params.type);
  const { q, status, contact_id, from, to } = req.query;
  let where = 'd.company_id=? AND d.doc_type=?';
  const p = [req.cid, type];
  if (status === 'overdue') { where += ` AND d.status='open' AND d.due_date < ?`; p.push(today()); }
  else if (status) { where += ' AND d.status=?'; p.push(status); }
  if (contact_id) { where += ' AND d.contact_id=?'; p.push(contact_id); }
  if (from) { where += ' AND d.date>=?'; p.push(from); }
  if (to) { where += ' AND d.date<=?'; p.push(to); }
  if (q) { where += ' AND (d.number LIKE ? OR d.ncf LIKE ? OR c.name LIKE ?)'; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const fromSql = 'purchase_docs d JOIN contacts c ON c.id=d.contact_id';
  const whereSql = where;
  const select = `SELECT d.id, d.opening_batch_id, d.number, d.ncf, d.date, d.due_date, d.status, d.total, d.paid, d.tax, d.contact_id,
      c.name contact_name, c.identification contact_identification, ROUND(d.total-d.paid,2) balance`;
  const page = parsePaging(req.query, { sortWhitelist: SORTS, defaultOrder: 'd.date DESC, d.id DESC' });
  const count = get(`SELECT COUNT(*) count FROM ${fromSql} WHERE ${whereSql}`, ...p).count;
  if (page.paged) setPageHeaders(res, count);
  else if (count > page.limit) setTruncatedHeaders(res, count, { route: '/purchases/:type', companyId: req.cid, limit: page.limit });
  const pagingParams = page.paged ? [page.limit, page.offset] : [];
  res.json(all(`${select} FROM ${fromSql} WHERE ${whereSql} ORDER BY ${page.orderBy}`, ...p, ...pagingParams));
}));

purchases.get('/:type/:id', h((req, res) => {
  const type = checkType(req.params.type);
  const d = loadDoc(req.cid, req.params.id);
  if (d.doc_type !== type) throw new HttpError(404, 'Documento no encontrado.');
  res.json(d);
}));

function applyInventory(cid, doc, lines) {
  const sign = ['bill', 'minor_expense'].includes(doc.doc_type) ? 1 : doc.doc_type === 'debit_note' ? -1 : 0;
  if (!sign || doc.status === 'void' || doc.status === 'draft') return;
  for (const l of lines) {
    if (!l.item_id) continue;
    // Costo unitario neto de descuento + impuestos no acreditables
    const extra = lineTaxes(l).filter((t) => !(t.type === 'ITBIS' && t.creditable)).reduce((s, t) => s + (t.amount || 0), 0);
    const factor = l.unit_factor > 0 ? l.unit_factor : 1; // botella → unidades base (ml)
    const unit = l.quantity ? (l.subtotal + extra) / (l.quantity * factor) : l.price;
    addMovement(cid, {
      item_id: l.item_id, date: doc.date, quantity: sign * l.quantity * factor, unit_cost: unit,
      ref_type: sign > 0 ? 'purchase' : 'debit_note', ref_id: doc.id, warehouse_id: doc.warehouse_id,
      note: `${sign > 0 ? 'Factura de proveedor' : 'Nota débito'} ${doc.number || ''}`,
    });
  }
}

function validate(cid, type, b, previousCostCenterId = null) {
  if (['debit_note'].includes(type) && b.related_id && get('SELECT opening_batch_id FROM purchase_docs WHERE company_id=? AND id=?', cid, b.related_id)?.opening_batch_id)
    throw new HttpError(409, 'Los saldos iniciales se corrigen desde Saldos iniciales');
  const contact = type === 'minor_expense' && !b.contact_id
    ? get(`SELECT * FROM contacts WHERE company_id=? AND system_key='informal'`, cid)
    : get('SELECT * FROM contacts WHERE id=? AND company_id=?', b.contact_id, cid);
  if (!contact) throw new HttpError(400, 'Selecciona un proveedor.');
  const ncf = b.ncf ? String(b.ncf).trim().toUpperCase() : null;
  if (ncf && !NCF_RE.test(ncf)) throw new HttpError(400, 'El NCF no tiene un formato válido (ej. B0100000001 o E310000000001).');
  for (const l of b.lines || []) {
    if (!l.item_id && !l.category_id) throw new HttpError(400, 'Cada línea debe tener un ítem o una categoría de gasto.');
    if (l.item_id && get(`SELECT 1 FROM items WHERE id=? AND (type='kit' OR has_variants=1)`, l.item_id))
      throw new HttpError(400, 'Los combos y productos con variantes no se compran directamente; usa sus componentes o variantes.');
  }
  const calc = computeLines(cid, b.lines);
  for (const [t, k, label] of [['warehouses', 'warehouse_id', 'Almacén'], ['cost_centers', 'cost_center_id', 'Centro de costo']])
    if (b[k] && !get(`SELECT 1 FROM ${t} WHERE id=? AND company_id=?`, b[k], cid)) throw new HttpError(400, `${label} inválido.`);
  assertCostCenterOpen(cid, b.cost_center_id, previousCostCenterId);
  // NM5: imputación opcional de cada línea a una partida del proyecto del centro de costo.
  projectLineKeysFor(cid, b.cost_center_id, b.lines).forEach((key, i) => { if (calc.lines[i]) calc.lines[i].project_line_key = key; });
  // NM8: comprar en la unidad de compra del artículo (botella → ml). El total de la línea no cambia; solo el inventario.
  (b.lines || []).forEach((raw, i) => {
    if (!raw?.in_purchase_unit || !calc.lines[i]) return;
    const factor = calc.lines[i].item_id ? get('SELECT purchase_factor FROM items WHERE id=? AND company_id=?', calc.lines[i].item_id, cid)?.purchase_factor : null;
    if (!factor) throw new HttpError(400, `Línea ${i + 1}: el artículo no tiene unidad de compra configurada.`);
    calc.lines[i].unit_factor = factor;
  });
  let related = null;
  if (type === 'debit_note') {
    related = get(`SELECT * FROM purchase_docs WHERE id=? AND company_id=? AND doc_type='bill'`, b.related_id, cid);
    if (!related || related.status === 'void') throw new HttpError(400, 'Selecciona una factura de proveedor válida.');
  }
  const date = b.date || today();
  assertPeriodOpen(cid, date);
  return { contact, ncf, calc, related, date };
}

function saveLines(docId, lines) {
  for (const l of lines) insert('purchase_doc_lines', { ...l, doc_id: docId });
}

/** Crea un documento de compra. Los gastos menores (B13) generan su NCF y se pagan al instante. */
export function createPurchaseDoc(cid, userId, type, b) {
  checkType(type);
  const req = { cid, user: { id: userId } };
  return tx(() => {
    const { contact, ncf: givenNcf, calc, related, date } = validate(req.cid, type, b);
    if (type === 'minor_expense' && !get('SELECT 1 FROM bank_accounts WHERE id=? AND company_id=?', b.account_id, cid))
      throw new HttpError(400, 'Selecciona la cuenta bancaria o caja de donde sale el gasto.');
    let ncf = givenNcf;
    if (ncf && get(`SELECT 1 FROM purchase_docs WHERE company_id=? AND contact_id=? AND ncf=? AND status<>'void'`, req.cid, contact.id, ncf))
      throw new HttpError(409, 'Ya registraste una factura con ese NCF para este proveedor.');
    const template = resolveTemplate(req.cid, type === 'debit_note' ? 'bill' : type, b.template_id);
    const number = takeNumber(req.cid, template, date);
    if (type === 'minor_expense') ncf = number; // el B13 lo emite la propia empresa
    const ret = type === 'bill' || type === 'minor_expense' ? resolveRetentions(cid, b, calc) : { rows: [], itbis_withheld: 0, isr_withheld: 0 };
    const itbisW = ret.itbis_withheld, isrW = ret.isr_withheld;
    if (itbisW > calc.byType.itbis + 0.005) throw new HttpError(400, 'El ITBIS retenido no puede superar el ITBIS de la factura.');
    const docId = insert('purchase_docs', {
      company_id: req.cid, doc_type: type, template_id: template.id, number, ncf, contact_id: contact.id, date,
      due_date: b.due_date || addDays(date, contact.payment_term_days), status: 'open',
      subtotal: calc.subtotal, discount: calc.discount, tax: calc.tax, total: calc.total,
      itbis_withheld: itbisW, isr_withheld: isrW, expense_type: b.expense_type || '02',
      related_id: related?.id || null, notes: b.notes || null, created_by: req.user.id,
      warehouse_id: b.warehouse_id || defaultWarehouse(cid), cost_center_id: b.cost_center_id || null, recurring_id: b.recurring_id || null,
      itbis: calc.byType.itbis, isc: calc.byType.isc, tip: calc.byType.tip, other_tax: calc.byType.other_tax, itbis_to_cost: calc.byType.itbis_to_cost,
    });
    saveLines(docId, calc.lines);
    saveRetentions('purchase', docId, ret.rows);
    applyInventory(req.cid, { id: docId, doc_type: type, status: 'open', date, number, warehouse_id: b.warehouse_id || defaultWarehouse(cid) }, calc.lines);
    if (type === 'bill' || type === 'minor_expense') recalcPurchaseDoc(docId);
    if (type === 'debit_note') { run(`UPDATE purchase_docs SET status='closed' WHERE id=?`, docId); recalcPurchaseDoc(related.id); }
    if (b.source_id && type === 'bill')
      run(`UPDATE purchase_docs SET status='closed', related_id=? WHERE id=? AND company_id=? AND doc_type='purchase_order'`, docId, b.source_id, req.cid);
    post(req.cid, 'purchase', docId);
    auditLog(cid, { userId, action: 'created', entity: 'purchase_doc', entityId: docId,
      after: get('SELECT id,doc_type,number,ncf,contact_id,date,status,total FROM purchase_docs WHERE id=? AND company_id=?', docId, cid) });
    if (['bill', 'minor_expense'].includes(type)) {
      touchActivity(cid, 'purchases', { significant: true });
      recordActivity(cid, 'first_purchase', { module: 'purchases', userId, dedupeKey: 'milestone:first_purchase' });
    }
    if (type === 'minor_expense') {
      const d = get('SELECT * FROM purchase_docs WHERE id=?', docId);
      createPayment(cid, userId, 'out', {
        account_id: b.account_id, contact_id: contact.id, date, method: b.method || 'cash', cost_center_id: b.cost_center_id,
        allocations: [{ doc_id: docId, amount: round2(d.total - d.paid) }], notes: `Gasto menor ${number}`, skipAnalyticsCount: true,
      });
    }
    return docId;
  });
}

purchases.post('/:type', idempotent(), h((req, res) => {
  const id = createPurchaseDoc(req.cid, req.user.id, req.params.type, req.body || {});
  res.status(201).json(loadDoc(req.cid, id));
}));

purchases.put('/:type/:id', h((req, res) => {
  const type = checkType(req.params.type);
  const b = req.body || {};
  tx(() => {
    const doc = get('SELECT * FROM purchase_docs WHERE id=? AND company_id=? AND doc_type=?', req.params.id, req.cid, type);
    if (doc?.opening_batch_id) throw new HttpError(409, 'Los saldos iniciales se corrigen desde Saldos iniciales');
    if (!doc) throw new HttpError(404, 'Documento no encontrado.');
    const auditBefore = boundedAuditPayload({ ...docSnapshot('purchase_docs', doc.id, req.cid), derived: derivedSnapshot(req.cid, [type === 'debit_note' ? 'debit_note' : 'purchase', 'purchase'].map((refType) => ({ refType, refId: doc.id }))) });
    assertPeriodOpen(req.cid, doc.date);
    if (doc.status === 'void') throw new HttpError(400, 'No se puede editar un documento anulado.');
    const busy = get(
      `SELECT 1 FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.purchase_doc_id=? AND p.status<>'void'
       UNION SELECT 1 FROM purchase_docs WHERE related_id=? AND doc_type='debit_note' AND status<>'void'`, doc.id, doc.id);
    if (busy) throw new HttpError(400, 'El documento tiene pagos o notas débito asociadas; anúlalos antes de editar.');
    const { contact, ncf, calc, date } = validate(req.cid, type, { ...b, related_id: b.related_id || doc.related_id }, doc.cost_center_id);
    if (type === 'minor_expense') throw new HttpError(400, 'Los gastos menores no se editan; anúlalo y regístralo de nuevo.');
    removeMovements(req.cid, type === 'debit_note' ? 'debit_note' : 'purchase', doc.id);
    run('DELETE FROM purchase_doc_lines WHERE doc_id=?', doc.id);
    run('UPDATE purchase_docs SET warehouse_id=?, cost_center_id=? WHERE id=?', b.warehouse_id || doc.warehouse_id, b.cost_center_id || null, doc.id);
    const ret = type === 'bill' ? resolveRetentions(req.cid, b, calc) : { rows: [], itbis_withheld: 0, isr_withheld: 0 };
    run(
      `UPDATE purchase_docs SET contact_id=?, ncf=?, date=?, due_date=?, subtotal=?, discount=?, tax=?, total=?,
        itbis_withheld=?, isr_withheld=?, expense_type=?, notes=?, itbis=?, isc=?, tip=?, other_tax=?, itbis_to_cost=? WHERE id=?`,
      contact.id, ncf, date, b.due_date || addDays(date, contact.payment_term_days), calc.subtotal, calc.discount, calc.tax,
      calc.total, ret.itbis_withheld, ret.isr_withheld, b.expense_type || doc.expense_type,
      b.notes || null, calc.byType.itbis, calc.byType.isc, calc.byType.tip, calc.byType.other_tax, calc.byType.itbis_to_cost, doc.id);
    saveRetentions('purchase', doc.id, ret.rows);
    saveLines(doc.id, calc.lines);
    applyInventory(req.cid, { id: doc.id, doc_type: type, status: doc.status, date, number: doc.number, warehouse_id: b.warehouse_id || doc.warehouse_id }, calc.lines);
    if (type === 'bill') recalcPurchaseDoc(doc.id);
    if (type === 'debit_note' && doc.related_id) recalcPurchaseDoc(doc.related_id);
    post(req.cid, 'purchase', doc.id);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'updated', entity: 'purchase_doc', entityId: doc.id,
      before: auditBefore,
      after: boundedAuditPayload({ ...docSnapshot('purchase_docs', doc.id, req.cid), derived: derivedSnapshot(req.cid, [type === 'debit_note' ? 'debit_note' : 'purchase', 'purchase'].map((refType) => ({ refType, refId: doc.id }))) }) });
  });
  res.json(loadDoc(req.cid, req.params.id));
}));

purchases.post('/:type/:id/void', h((req, res) => {
  const type = checkType(req.params.type);
  tx(() => {
    const doc = get('SELECT * FROM purchase_docs WHERE id=? AND company_id=? AND doc_type=?', req.params.id, req.cid, type);
    if (doc?.opening_batch_id) throw new HttpError(409, 'Los saldos iniciales se corrigen desde Saldos iniciales');
    if (!doc) throw new HttpError(404, 'Documento no encontrado.');
    const auditBefore = boundedAuditPayload({ ...docSnapshot('purchase_docs', doc.id, req.cid), derived: derivedSnapshot(req.cid, [type === 'debit_note' ? 'debit_note' : 'purchase', 'purchase'].map((refType) => ({ refType, refId: doc.id }))) });
    assertPeriodOpen(req.cid, doc.date);
    if (doc.status === 'void') throw new HttpError(400, 'El documento ya está anulado.');
    if (type === 'bill') {
      const pay = get(`SELECT 1 FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.purchase_doc_id=? AND p.status<>'void'`, doc.id);
      if (pay) throw new HttpError(400, 'La factura tiene pagos registrados. Anula primero los pagos.');
      if (get('SELECT 1 FROM advance_applications WHERE purchase_doc_id=?', doc.id))
        throw new HttpError(400, 'La factura tiene anticipos aplicados. Deshaz las aplicaciones primero.');
    }
    if (type === 'minor_expense') {
      // El pago del gasto menor se anula junto con el documento
      for (const p of all(`SELECT DISTINCT p.id, p.direction FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.purchase_doc_id=? AND p.status<>'void'`, doc.id)) {
        const payment = get('SELECT * FROM payments WHERE id=? AND company_id=?', p.id, req.cid);
        const paymentBefore = boundedAuditPayload(paymentSnapshot(req.cid, p.id));
        run(`UPDATE payments SET status='void' WHERE id=?`, p.id);
        run(`DELETE FROM bank_transactions WHERE ref_type='payment_out' AND ref_id=?`, p.id);
        post(req.cid, 'payment', p.id);
        auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'voided', entity: payment.kind === 'advance' ? 'advance' : 'payment', entityId: p.id,
          before: paymentBefore,
          after: boundedAuditPayload(paymentSnapshot(req.cid, p.id)) });
      }
    }
    removeMovements(req.cid, type === 'debit_note' ? 'debit_note' : 'purchase', doc.id);
    run(`UPDATE purchase_docs SET status='void', void_reason=? WHERE id=?`, req.body?.reason || null, doc.id);
    if (type === 'debit_note' && doc.related_id) recalcPurchaseDoc(doc.related_id);
    // El pago del gasto menor se anuló arriba sin pasar por la anulación de pagos: recalcula lo pagado.
    if (type === 'minor_expense') recalcPurchaseDoc(doc.id);
    post(req.cid, 'purchase', doc.id);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'voided', entity: 'purchase_doc', entityId: doc.id,
      before: auditBefore,
      after: boundedAuditPayload({ ...docSnapshot('purchase_docs', doc.id, req.cid), derived: derivedSnapshot(req.cid, [type === 'debit_note' ? 'debit_note' : 'purchase', 'purchase'].map((refType) => ({ refType, refId: doc.id }))) }) });
  });
  res.json(loadDoc(req.cid, req.params.id));
}));

purchases.delete('/:type/:id', h((req, res) => {
  const type = checkType(req.params.type);
  const doc = get('SELECT * FROM purchase_docs WHERE id=? AND company_id=? AND doc_type=?', req.params.id, req.cid, type);
  if (doc?.opening_batch_id) throw new HttpError(409, 'Los saldos iniciales se corrigen desde Saldos iniciales');
  if (type !== 'purchase_order') throw new HttpError(400, 'Solo se pueden eliminar órdenes de compra. Anula el documento en su lugar.');
  if (doc) assertPeriodOpen(req.cid, doc.date);
  run('DELETE FROM purchase_docs WHERE id=? AND company_id=? AND doc_type=?', req.params.id, req.cid, type);
  res.json({ ok: true });
}));
