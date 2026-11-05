import { boundedAuditPayload, docSnapshot, derivedSnapshot } from '../audit-snapshot.js';
import { syncInvoicePoints } from '../loyalty-ledger.js';
import { reviewPaymentReport } from '../payment-report-review.js';
import { Router } from 'express';
import { assertCostCenterOpen } from './projects.js';
import { recordActivity, touchActivity } from '../analytics/events.js';
import { all, get, insert, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import {
  h, HttpError, computeLines, resolveTemplate, takeNumber, addMovement, removeMovements,
  recalcSalesDoc, today, addDays, round2, MOVE_REF, resolveRetentions, saveRetentions,
} from '../lib.js';
import { assertPeriodOpen, post } from '../ledger.js';
import { defaultWarehouse } from '../db.js';
import { timbreUrl } from './ecf.js';
import { assertFiscalBuyer, assertValidIdentification } from '../dgii.js';
import { listHardCap, parsePaging, setPageHeaders, setTruncatedHeaders } from '../pagination.js';
import { idempotent } from '../idempotency.js';
import { priceForQuantity, tierPriceForQuantity } from '../price-tiers.js';
import { creditCheck } from '../credit.js';

export const sales = Router();

const TYPES = ['invoice', 'quote', 'order', 'credit_note', 'sales_debit_note', 'remission'];
const checkType = (t) => {
  if (!TYPES.includes(t)) throw new HttpError(404, 'Tipo de documento no válido.');
  return t;
};
const SORTS = { number: 'd.number', date: 'd.date', due_date: 'd.due_date', contact_name: 'c.name', total: 'd.total', balance: '(d.total-d.paid)', id: 'd.id' };

export function loadDoc(cid, id) {
  const d = get(
    `SELECT d.*, c.name contact_name, c.identification contact_identification, c.id_type contact_id_type,
       c.address contact_address, c.city contact_city, c.phone contact_phone, c.email contact_email,
       t.name template_name, t.is_fiscal, t.valid_until template_valid_until, r.number related_number, r.date related_date,
       w.name warehouse_name, pl.name price_list_name, cc.name cost_center_name,
       (SELECT COUNT(*) FROM customer_payment_reports pr WHERE pr.company_id=d.company_id AND pr.doc_id=d.id AND pr.status='pending') pending_payment_reports
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     LEFT JOIN number_templates t ON t.id=d.template_id
     LEFT JOIN sales_docs r ON r.id=d.related_id
     LEFT JOIN warehouses w ON w.id=d.warehouse_id
     LEFT JOIN price_lists pl ON pl.id=d.price_list_id
     LEFT JOIN cost_centers cc ON cc.id=d.cost_center_id
     WHERE d.id=? AND d.company_id=?`, id, cid);
  if (!d) throw new HttpError(404, 'Documento no encontrado.');
  d.lines = all(
    `SELECT l.*, i.name item_name, i.reference item_reference, i.unit FROM sales_doc_lines l
     LEFT JOIN items i ON i.id=l.item_id WHERE l.doc_id=? ORDER BY l.id`, id);
  d.remissions = all(`SELECT r.id, r.number, r.date FROM sales_invoice_remissions x
    JOIN sales_docs r ON r.id=x.remission_id WHERE x.invoice_id=? ORDER BY r.id`, id);
  d.remission_ids = d.remissions.map((r) => r.id);
  d.payments = all(
    `SELECT p.id, p.number, p.date, p.method, p.status, a.amount, b.name account_name FROM payment_allocations a
     JOIN payments p ON p.id=a.payment_id JOIN bank_accounts b ON b.id=p.account_id
     WHERE a.sales_doc_id=? ORDER BY p.date`, id);
  d.credit_notes = all(
    `SELECT id, number, date, total, status FROM sales_docs WHERE company_id=? AND related_id=? AND doc_type='credit_note' ORDER BY date`, cid, id);
  d.credit_total = Math.round(d.credit_notes.filter((n) => n.status !== 'void').reduce((sum, n) => sum + n.total, 0) * 100) / 100;
  d.debit_notes = all(`SELECT id, number, date, total, status FROM sales_docs WHERE company_id=? AND related_id=? AND doc_type='sales_debit_note' ORDER BY date`, cid, id);
  d.payments.push(...all(`SELECT p.id, a.id application_id, p.number, a.date, 'advance' kind, p.method, p.status, a.amount, b.name account_name
    FROM advance_applications a JOIN payments p ON p.id=a.payment_id JOIN bank_accounts b ON b.id=p.account_id
    WHERE a.sales_doc_id=? ORDER BY a.date`, id));
  d.balance = round2(d.total - d.paid);
  d.retentions = all(`SELECT * FROM doc_retentions WHERE doc_kind='sales' AND doc_id=?`, id);
  d.ecf_events = d.ecf_status ? all('SELECT event, detail, created_at FROM ecf_events WHERE sales_doc_id=? ORDER BY id DESC', id) : [];
  if (d.ecf_security_code) {
    const company = get('SELECT rnc, ecf_settings FROM companies WHERE id=?', cid);
    d.timbre_url = timbreUrl(d, company, JSON.parse(company.ecf_settings || '{}').environment || 'testecf');
  }
  delete d.ecf_xml;
  return d;
}

sales.get('/:type/summary', h((req, res) => {
  const type = checkType(req.params.type);
  const { q, status, contact_id, from, to } = req.query;
  let where = 'd.company_id=? AND d.doc_type=?';
  const p = [req.cid, type];
  if (status === 'overdue') { where += " AND d.status='open' AND d.due_date < ?"; p.push(today()); }
  else if (status === 'returned' && type === 'invoice') where += " AND d.status NOT IN ('void','draft') AND (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') >= d.total - 0.005 AND (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') > 0.004";
  else if (status === 'closed' && type === 'invoice') where += " AND d.status='closed' AND (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') < d.total - 0.005";
  else if (status) { where += ' AND d.status=?'; p.push(status); }
  if (contact_id) { where += ' AND d.contact_id=?'; p.push(contact_id); }
  if (from) { where += ' AND d.date>=?'; p.push(from); }
  if (to) { where += ' AND d.date<=?'; p.push(to); }
  // Los totales no cuentan documentos anulados (igual que las tarjetas anteriores), salvo al filtrar por anuladas
  if (status !== 'void') where += " AND d.status<>'void'";
  if (q) { where += ' AND (d.number LIKE ? OR c.name LIKE ? OR c.identification LIKE ?)'; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const row = get(`SELECT COUNT(*) count, COALESCE(SUM(d.total),0) total, COALESCE(SUM(d.paid),0) paid,
    COALESCE(SUM(d.total-d.paid),0) balance,
    SUM(CASE WHEN d.status='open' AND d.due_date < ? THEN 1 ELSE 0 END) overdue_count,
    COALESCE(SUM(CASE WHEN d.status='open' AND d.due_date < ? THEN d.total-d.paid ELSE 0 END),0) overdue_balance,
    SUM(CASE WHEN d.status='open' THEN 1 ELSE 0 END) open_count,
    SUM(CASE WHEN d.status='closed' AND (?<>'invoice' OR (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') < d.total - 0.005) THEN 1 ELSE 0 END) closed_count
    FROM sales_docs d JOIN contacts c ON c.id=d.contact_id WHERE ${where}`, today(), today(), type, ...p);
  res.json(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v || 0])));
}));

// Reportes enviados desde el portal público: revisar el comprobante no registra un cobro.
function paymentReportDoc(req) {
  const doc = loadDoc(req.cid, req.params.id);
  if (doc.doc_type !== 'invoice') throw new HttpError(404, 'Documento no encontrado.');
  return doc;
}
sales.get('/invoice/:id/payment-reports', h((req, res) => {
  const doc = paymentReportDoc(req);
  res.json(all(`SELECT id, amount, bank_name, reference, date, notes, status, created_at, rejection_reason, resolved_at, resolved_by,
      CASE WHEN receipt_img IS NOT NULL AND receipt_img<>'' THEN 1 ELSE 0 END has_receipt
    FROM customer_payment_reports WHERE company_id=? AND doc_id=? ORDER BY id DESC`, req.cid, doc.id));
}));
sales.get('/invoice/:id/payment-reports/:rid/receipt', h((req, res) => {
  paymentReportDoc(req);
  const report = get('SELECT receipt_img FROM customer_payment_reports WHERE id=? AND doc_id=? AND company_id=?', req.params.rid, req.params.id, req.cid);
  if (!report) throw new HttpError(404, 'Comprobante no encontrado.');
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(report.receipt_img || '');
  if (!match) throw new HttpError(404, 'Comprobante no encontrado.');
  res.setHeader('Content-Type', `image/${match[1]}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(Buffer.from(match[2], 'base64'));
}));
for (const decision of ['accept', 'reject']) sales.post(`/invoice/:id/payment-reports/:rid/${decision}`, h((req, res) => {
  const doc = paymentReportDoc(req);
  res.json(reviewPaymentReport(req, req.params.rid, decision, doc.id));
}));

sales.get('/:type', h((req, res) => {
  const type = checkType(req.params.type);
  const { q, status, contact_id, from, to } = req.query;
  let where = 'd.company_id=? AND d.doc_type=?';
  const p = [req.cid, type];
  if (status === 'overdue') { where += ` AND d.status='open' AND d.due_date < ?`; p.push(today()); }
  else if (status === 'returned' && type === 'invoice') where += " AND d.status NOT IN ('void','draft') AND (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') >= d.total - 0.005 AND (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') > 0.004";
  else if (status === 'closed' && type === 'invoice') where += " AND d.status='closed' AND (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') < d.total - 0.005";
  else if (status) { where += ' AND d.status=?'; p.push(status); }
  if (contact_id) { where += ' AND d.contact_id=?'; p.push(contact_id); }
  if (from) { where += ' AND d.date>=?'; p.push(from); }
  if (to) { where += ' AND d.date<=?'; p.push(to); }
  if (q) { where += ' AND (d.number LIKE ? OR c.name LIKE ? OR c.identification LIKE ?)'; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const fromSql = 'sales_docs d JOIN contacts c ON c.id=d.contact_id';
  const whereSql = where;
  const select = `SELECT d.id, d.opening_batch_id, d.number, d.date, d.due_date, d.status, d.total, d.paid, d.tax, d.subtotal, d.contact_id,
      c.name contact_name, c.identification contact_identification, ROUND(d.total-d.paid,2) balance,
      (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') credit_total`;
  const page = parsePaging(req.query, { sortWhitelist: SORTS, defaultOrder: 'd.date DESC, d.id DESC' });
  const count = get(`SELECT COUNT(*) count FROM ${fromSql} WHERE ${whereSql}`, ...p).count;
  if (page.paged) setPageHeaders(res, count);
  else if (count > page.limit) setTruncatedHeaders(res, count, { route: '/sales/:type', companyId: req.cid, limit: page.limit });
  const pagingParams = page.paged ? [page.limit, page.offset] : [];
  res.json(all(`${select} FROM ${fromSql} WHERE ${whereSql} ORDER BY ${page.orderBy}`, ...p, ...pagingParams));
}));

sales.get('/remissions/pending', h((req, res) => {
  const contactId = Number(req.query.contact_id);
  if (!Number.isInteger(contactId) || contactId < 1) throw new HttpError(400, 'Selecciona un cliente válido.');
  if (!get('SELECT 1 FROM contacts WHERE id=? AND company_id=? AND is_client=1', contactId, req.cid))
    throw new HttpError(400, 'El cliente no es válido.');
  const cap = listHardCap();
  const total = get(`SELECT COUNT(*) count FROM sales_docs d
    WHERE d.company_id=? AND d.contact_id=? AND d.doc_type='remission' AND d.status='open'
      AND NOT EXISTS (SELECT 1 FROM sales_invoice_remissions x WHERE x.remission_id=d.id)`, req.cid, contactId).count;
  const remissions = all(`SELECT d.id, d.number, d.date, d.total, d.notes FROM sales_docs d
    WHERE d.company_id=? AND d.contact_id=? AND d.doc_type='remission' AND d.status='open'
      AND NOT EXISTS (SELECT 1 FROM sales_invoice_remissions x WHERE x.remission_id=d.id)
    ORDER BY d.date, d.id LIMIT ?`, req.cid, contactId, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/sales/remissions/pending', companyId: req.cid, limit: cap });
  for (const d of remissions) d.lines = all(`SELECT l.id, l.item_id, l.description, l.quantity, l.price, l.discount_pct,
    l.tax_id, l.taxes, l.tax_rate, l.item_id, i.name item_name FROM sales_doc_lines l
    LEFT JOIN items i ON i.id=l.item_id WHERE l.doc_id=? ORDER BY l.id`, d.id);
  res.json(remissions);
}));

sales.get('/:type/:id', h((req, res) => {
  const type = checkType(req.params.type);
  const d = loadDoc(req.cid, req.params.id);
  if (d.doc_type !== type) throw new HttpError(404, 'Documento no encontrado.');
  res.json(d);
}));

/** Aplica efectos de inventario de una factura, conduce o nota de crédito. */
function applyInventory(cid, doc, lines) {
  const ref = MOVE_REF[doc.doc_type];
  if (!ref || doc.status === 'draft' || doc.status === 'void') return;
  const sign = doc.doc_type === 'credit_note' ? 1 : -1;
  const label = { invoice: 'Factura', remission: 'Conduce', credit_note: 'Nota de crédito' }[doc.doc_type];
  for (const l of lines) {
    if (!l.item_id) continue;
    addMovement(cid, {
      item_id: l.item_id, date: doc.date, quantity: sign * l.quantity, ref_type: ref, ref_id: doc.id,
      note: `${label} ${doc.number || ''}`, warehouse_id: doc.warehouse_id,
    });
  }
}

function checkRef(cid, table, id, label) {
  if (id && !get(`SELECT 1 FROM ${table} WHERE id=? AND company_id=?`, id, cid)) throw new HttpError(400, `${label} inválido.`);
  return id || null;
}

function validateBody(cid, type, b, previousCostCenterId = null) {
  if (['credit_note', 'sales_debit_note'].includes(type) && b.related_id && get('SELECT opening_batch_id FROM sales_docs WHERE company_id=? AND id=?', cid, b.related_id)?.opening_batch_id)
    throw new HttpError(409, 'Los saldos iniciales se corrigen desde Saldos iniciales');
  const contact = get('SELECT * FROM contacts WHERE id=? AND company_id=?', b.contact_id, cid);
  if (!contact) throw new HttpError(400, 'Selecciona un cliente.');
  const date = b.date || today();
  assertPeriodOpen(cid, date);
  const pricedLines = (b.lines || []).map((line) => {
    if (!line.item_id) return line;
    const item = get('SELECT id,price FROM items WHERE id=? AND company_id=?', line.item_id, cid);
    if (!item) return line;
    item.price_tiers = all('SELECT min_quantity,max_quantity,price FROM item_price_tiers WHERE item_id=? AND company_id=? ORDER BY min_quantity DESC', item.id, cid);
    const tierPrice = tierPriceForQuantity(item, line.quantity);
    return tierPrice === null ? line : { ...line, price: priceForQuantity(item, line.quantity) };
  });
  const calc = computeLines(cid, pricedLines);
  const ret = type === 'invoice' ? resolveRetentions(cid, b, calc) : { rows: [], itbis_withheld: 0, isr_withheld: 0 };
  if (ret.itbis_withheld > calc.byType.itbis + 0.005) throw new HttpError(400, 'El ITBIS retenido no puede superar el ITBIS de la factura.');
  if (ret.isr_withheld > calc.subtotal - calc.discount + 0.005) throw new HttpError(400, 'El ISR retenido no puede superar el subtotal.');
  let related = null;
  if (type === 'credit_note' || type === 'sales_debit_note') {
    related = get(`SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type='invoice'`, b.related_id, cid);
    if (!related || related.status === 'void' || related.status === 'draft') throw new HttpError(400, 'Selecciona una factura válida para afectar.');
    if (related.contact_id !== contact.id) throw new HttpError(400, 'La factura no pertenece al cliente seleccionado.');
  }
  const extra = {
    warehouse_id: checkRef(cid, 'warehouses', b.warehouse_id, 'Almacén') || defaultWarehouse(cid),
    price_list_id: checkRef(cid, 'price_lists', b.price_list_id, 'Lista de precios'),
    cost_center_id: checkRef(cid, 'cost_centers', b.cost_center_id, 'Centro de costo'),
  };
  assertCostCenterOpen(cid, extra.cost_center_id, previousCostCenterId);
  return { contact, date, calc, related, extra, ret };
}

const taxCols = (calc) => ({ itbis: calc.byType.itbis, isc: calc.byType.isc, tip: calc.byType.tip, other_tax: calc.byType.other_tax });

/** Crea un documento de venta. Reutilizado por las facturas recurrentes. */
export function createSalesDoc(cid, userId, type, b, context = {}) {
  checkType(type);
  return tx(() => {
    const { contact, date, calc, related, extra, ret } = validateBody(cid, type, b);
    const selectedRemissionIds = type === 'invoice' ? [...new Set((Array.isArray(b.remission_ids) ? b.remission_ids : []).map(Number))] : [];
    const selectedRemissions = selectedRemissionIds.map((id) => {
      const d = get(`SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type='remission'`, id, cid);
      if (!d || d.contact_id !== contact.id || d.status !== 'open' || get('SELECT 1 FROM sales_invoice_remissions WHERE remission_id=?', id))
        throw new HttpError(400, 'Uno de los conduces ya fue facturado o no pertenece al cliente.');
      return d;
    });
    if (b.draft && selectedRemissions.length) throw new HttpError(400, 'No se pueden asociar conduces a una factura en borrador.');
    const sourceLineIds = new Set(selectedRemissions.flatMap((d) => all('SELECT id FROM sales_doc_lines WHERE doc_id=?', d.id).map((l) => l.id)));
    const submittedSourceIds = (b.lines || []).map((l) => Number(l.remission_line_id)).filter(Boolean);
    if (submittedSourceIds.some((id) => !sourceLineIds.has(id)) ||
      selectedRemissions.some((d) => all('SELECT id FROM sales_doc_lines WHERE doc_id=?', d.id).some((l) => !submittedSourceIds.includes(l.id))))
      throw new HttpError(400, 'Las líneas asociadas no coinciden con los conduces seleccionados.');
    if (related) {
      const pending = round2(related.total - related.paid);
      if (type === 'credit_note' && calc.total > pending + 0.005 && !b.pos_refund)
        throw new HttpError(400, `El total de la nota de crédito excede el saldo pendiente de la factura (${pending}).`);
    }
    const status = b.draft && type === 'invoice' ? 'draft' : 'open';
    const overrideCredit = b.override_credit === true;
    let creditOverrideReason = null;
    if (type === 'invoice' && status !== 'draft' && (b.payment_method || 'credit') === 'credit') {
      const pendingAmount = Math.max(0, round2(calc.total - Number(context.creditPaid || 0)));
      const credit = creditCheck(cid, contact.id, pendingAmount);
      if (credit?.is_blocked) {
        if (!(overrideCredit && context.user?.role === 'admin')) throw new HttpError(403, credit.block_reason || 'El cliente está bloqueado para ventas a crédito.', 'credit_blocked', { block_reason: credit.block_reason });
        creditOverrideReason = credit.block_reason;
      } else if (overrideCredit && context.user?.role !== 'admin') {
        throw new HttpError(403, 'Solo un administrador puede autorizar una excepción de crédito.');
      }
    }
    const template = resolveTemplate(cid, type, b.template_id || (type === 'invoice' ? contact.default_template_id : null));
    if (template.doc_type !== type) throw new HttpError(400, 'La numeración no corresponde al tipo de documento.');
    if (type === 'invoice' && status !== 'draft') assertFiscalBuyer(template, contact);
    if (type === 'invoice' && template.is_fiscal && contact.identification)
      assertValidIdentification(contact.identification, contact.id_type || 'RNC');
    const number = status === 'draft' ? null : takeNumber(cid, template, date);
    const due = b.due_date || (type === 'quote' ? addDays(date, 30) : addDays(date, contact.payment_term_days));
    const docId = insert('sales_docs', {
      company_id: cid, doc_type: type, template_id: template.id, number, contact_id: contact.id,
      date, due_date: due, status, subtotal: calc.subtotal, discount: calc.discount, tax: calc.tax, total: calc.total,
      related_id: related?.id ?? null, income_type: b.income_type || '01',
      payment_method: b.payment_method || 'credit', seller: b.seller || null, notes: b.notes || null,
      terms: b.terms || null, footer: b.footer || null, created_by: userId, recurring_id: b.recurring_id || null,
      itbis_withheld: ret.itbis_withheld, isr_withheld: ret.isr_withheld, ...extra, ...taxCols(calc),
      ecf_status: number && /^E\d{2}/.test(number) ? 'pending' : null,
    });
    for (const [i, l] of calc.lines.entries()) {
      const { category_id, ...line } = l;
      const sourceId = Number(b.lines?.[i]?.remission_line_id) || null;
      insert('sales_doc_lines', { ...line, doc_id: docId, remission_line_id: sourceId });
    }
    for (const remission of selectedRemissions) {
      insert('sales_invoice_remissions', { invoice_id: docId, remission_id: remission.id });
      run(`UPDATE sales_docs SET status='closed', related_id=? WHERE id=?`, docId, remission.id);
    }
    saveRetentions('sales', docId, ret.rows);
    const removedRemissionMovements = [];
    // Documento de origen: cotización, orden o conduce convertidos en factura
    if (b.source_id && type === 'invoice') {
      const src = get(`SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type IN ('quote','order','remission')`, b.source_id, cid);
      if (src) {
        // El conduce ya descontó inventario: se traslada el movimiento a la factura
        if (src.doc_type === 'remission' && !selectedRemissionIds.includes(src.id)) {
          removedRemissionMovements.push({ id: src.id, derived: derivedSnapshot(cid, [{ refType: 'remission', refId: src.id }]) });
          removeMovements(cid, 'remission', src.id);
        }
        run(`UPDATE sales_docs SET status='closed', related_id=? WHERE id=?`, docId, src.id);
      }
    }
    const invoiceLines = type === 'invoice' ? calc.lines.filter((_, i) => !submittedSourceIds.includes(Number(b.lines?.[i]?.remission_line_id))) : calc.lines;
    applyInventory(cid, { id: docId, doc_type: type, status, date, number, warehouse_id: extra.warehouse_id }, invoiceLines);
    if (related) recalcSalesDoc(related.id);
    if (type === 'invoice' || type === 'sales_debit_note') recalcSalesDoc(docId);
    if (type === 'credit_note') run(`UPDATE sales_docs SET status='closed' WHERE id=?`, docId);
    post(cid, 'sales', docId);
    if (!/^E\d{2}/.test(number || '')) auditLog(cid, { userId, ip: context.ip || null, action: 'created', entity: 'sales_doc', entityId: docId,
      after: boundedAuditPayload({ ...get('SELECT id,doc_type,number,contact_id,date,status,total FROM sales_docs WHERE id=? AND company_id=?', docId, cid),
        ...(removedRemissionMovements.length ? { removed_remission_movements: removedRemissionMovements } : {}) }) });
    if (overrideCredit && context.user?.role === 'admin') auditLog(cid, { userId, ip: context.ip || null, action: 'credit_override', entity: 'sales_doc', entityId: docId,
      after: { contact_id: contact.id, amount: round2(calc.total - Number(context.creditPaid || 0)), reason: creditOverrideReason || 'Excepción explícita solicitada por administrador.' } });
    if (type === 'invoice' && status !== 'draft') {
      const isPos = Boolean(b.shift_id);
      touchActivity(cid, isPos ? 'pos' : 'sales', { significant: true });
      recordActivity(cid, 'first_sale', { module: isPos ? 'pos' : 'sales', userId, dedupeKey: 'milestone:first_sale' });
      if (isPos) recordActivity(cid, 'first_pos_sale', { module: 'pos', userId, dedupeKey: 'milestone:first_pos_sale' });

    }
    if (type === 'invoice') syncInvoicePoints(cid, docId, userId);
    if (type === 'credit_note' && related) syncInvoicePoints(cid, related.id, userId);
    return docId;
  });
}

sales.post('/:type', idempotent(), h((req, res) => {
  const id = createSalesDoc(req.cid, req.user.id, req.params.type, req.body || {}, { ip: req.ip, user: req.user });
  res.status(201).json(loadDoc(req.cid, id));
}));

sales.put('/:type/:id', h((req, res) => {
  const type = checkType(req.params.type);
  const b = req.body || {};
  tx(() => {
    const doc = get('SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type=?', req.params.id, req.cid, type);
    if (doc?.opening_batch_id) throw new HttpError(409, 'Los saldos iniciales se corrigen desde Saldos iniciales');
    if (!doc) throw new HttpError(404, 'Documento no encontrado.');
    const auditBefore = boundedAuditPayload({ ...docSnapshot('sales_docs', doc.id, req.cid), derived: derivedSnapshot(req.cid, [MOVE_REF[type], 'sales'].filter(Boolean).map((refType) => ({ refType, refId: doc.id }))) });
    assertPeriodOpen(req.cid, doc.date);
    if (doc.status === 'void') throw new HttpError(400, 'No se puede editar un documento anulado.');
    if (type === 'remission' && doc.status === 'closed') throw new HttpError(400, 'El conduce ya fue facturado.');
    if (doc.ecf_status && !['pending', 'unsigned'].includes(doc.ecf_status))
      throw new HttpError(400, 'El comprobante electrónico ya fue firmado; emite una nota de crédito en su lugar.');
    const hasPayments = get(
      `SELECT 1 FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.sales_doc_id=? AND p.status<>'void'
       UNION SELECT 1 FROM advance_applications WHERE sales_doc_id=?
       UNION SELECT 1 FROM sales_docs WHERE related_id=? AND doc_type IN ('credit_note','sales_debit_note') AND status<>'void'`, doc.id, doc.id, doc.id);
    if (hasPayments) throw new HttpError(400, 'El documento tiene pagos o notas de crédito asociadas; anúlalos antes de editar.');
    const { contact, date, calc, related, extra, ret } = validateBody(req.cid, type, b, doc.cost_center_id);
    const existingRemissions = type === 'invoice' ? all('SELECT remission_id FROM sales_invoice_remissions WHERE invoice_id=?', doc.id).map((r) => r.remission_id) : [];
    const requestedIds = type === 'invoice' && Array.isArray(b.remission_ids) ? b.remission_ids.map(Number) : [];
    const newIds = [...new Set(requestedIds)].filter((x) => !existingRemissions.includes(x));
    const selectedRemissions = newIds.map((rid) => {
      const d = get(`SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type='remission' AND status='open'`, rid, req.cid);
      if (!d || d.contact_id !== contact.id || get('SELECT 1 FROM sales_invoice_remissions WHERE remission_id=?', rid))
        throw new HttpError(400, 'Uno de los conduces ya fue facturado o no pertenece al cliente.');
      return d;
    });
    const sourceLineIds = new Set([...existingRemissions, ...newIds].flatMap((rid) => all('SELECT id FROM sales_doc_lines WHERE doc_id=?', rid).map((l) => l.id)));
    const submittedSourceIds = (b.lines || []).map((l) => Number(l.remission_line_id)).filter(Boolean);
    if (submittedSourceIds.some((sid) => !sourceLineIds.has(sid)) ||
      [...existingRemissions, ...newIds].some((rid) => all('SELECT id FROM sales_doc_lines WHERE doc_id=?', rid).some((l) => !submittedSourceIds.includes(l.id))))
      throw new HttpError(400, 'Las líneas asociadas no coinciden con los conduces seleccionados.');
    assertPeriodOpen(req.cid, date);
    let { number, status } = doc;
    if (status === 'draft' && !b.draft) {
      if (type === 'invoice' && (b.payment_method || doc.payment_method || 'credit') === 'credit') {
        const credit = creditCheck(req.cid, contact.id, calc.total);
        if (credit?.is_blocked && !(b.override_credit === true && req.user.role === 'admin'))
          throw new HttpError(403, credit.block_reason || 'El cliente está bloqueado para ventas a crédito.', 'credit_blocked', { block_reason: credit.block_reason });
        if (b.override_credit === true && req.user.role !== 'admin') throw new HttpError(403, 'Solo un administrador puede autorizar una excepción de crédito.');
        if (b.override_credit === true && req.user.role === 'admin') auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'credit_override', entity: 'sales_doc', entityId: doc.id,
          after: { contact_id: contact.id, amount: calc.total, reason: credit?.block_reason || 'Excepción explícita solicitada por administrador.' } });
      }
      status = 'open';
      const template = resolveTemplate(req.cid, type, b.template_id || doc.template_id);
      if (type === 'invoice') assertFiscalBuyer(template, contact);
      number = takeNumber(req.cid, template, date);
    } else if (type === 'invoice' && status !== 'draft') {
      assertFiscalBuyer(resolveTemplate(req.cid, type, doc.template_id), contact);
    }
    if (MOVE_REF[type]) removeMovements(req.cid, MOVE_REF[type], doc.id);
    run('DELETE FROM sales_doc_lines WHERE doc_id=?', doc.id);
    run(
      `UPDATE sales_docs SET contact_id=?, date=?, due_date=?, status=?, number=?, subtotal=?, discount=?, tax=?, total=?,
        related_id=?, income_type=?, payment_method=?, seller=?, notes=?, terms=?, footer=?, itbis_withheld=?, isr_withheld=?,
        warehouse_id=?, price_list_id=?, cost_center_id=?, ecf_status=?, itbis=?, isc=?, tip=?, other_tax=? WHERE id=?`,
      contact.id, date, b.due_date || addDays(date, contact.payment_term_days), status, number, calc.subtotal, calc.discount,
      calc.tax, calc.total, related?.id ?? doc.related_id, b.income_type || doc.income_type, b.payment_method || doc.payment_method,
      b.seller || null, b.notes || null, b.terms || null, b.footer || null,
      ret.itbis_withheld, ret.isr_withheld, extra.warehouse_id, extra.price_list_id, extra.cost_center_id,
      number && /^E\d{2}/.test(number) ? 'pending' : null, calc.byType.itbis, calc.byType.isc, calc.byType.tip, calc.byType.other_tax, doc.id);
    if (type === 'invoice') saveRetentions('sales', doc.id, ret.rows);
    for (const [i, l] of calc.lines.entries()) {
      const { category_id, ...line } = l;
      const sourceId = Number(b.lines?.[i]?.remission_line_id) || null;
      insert('sales_doc_lines', { ...line, doc_id: doc.id, remission_line_id: sourceId });
    }
    for (const remission of selectedRemissions) {
      insert('sales_invoice_remissions', { invoice_id: doc.id, remission_id: remission.id });
      run(`UPDATE sales_docs SET status='closed', related_id=? WHERE id=?`, doc.id, remission.id);
    }
    const invoiceLines = type === 'invoice' ? calc.lines.filter((_, i) => !submittedSourceIds.includes(Number(b.lines?.[i]?.remission_line_id))) : calc.lines;
    applyInventory(req.cid, { id: doc.id, doc_type: type, status, date, number, warehouse_id: extra.warehouse_id }, invoiceLines);
    if (type === 'invoice' || type === 'sales_debit_note') recalcSalesDoc(doc.id);
    if (doc.related_id && ['credit_note', 'sales_debit_note'].includes(type)) recalcSalesDoc(doc.related_id);
    if (related && related.id !== doc.related_id) recalcSalesDoc(related.id);
    if (type === 'invoice') syncInvoicePoints(req.cid, doc.id, req.user.id);
    if (type === 'credit_note' && doc.related_id) syncInvoicePoints(req.cid, doc.related_id, req.user.id);
    post(req.cid, 'sales', doc.id);
    if (!/^E\d{2}/.test(doc.number || '')) auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'updated', entity: 'sales_doc', entityId: doc.id,
      before: auditBefore,
      after: boundedAuditPayload({ ...docSnapshot('sales_docs', doc.id, req.cid), derived: derivedSnapshot(req.cid, [MOVE_REF[type], 'sales'].filter(Boolean).map((refType) => ({ refType, refId: doc.id }))) }) });
  });
  res.json(loadDoc(req.cid, req.params.id));
}));

sales.post('/:type/:id/void', h((req, res) => {
  const type = checkType(req.params.type);
  tx(() => {
    const doc = get('SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type=?', req.params.id, req.cid, type);
    if (doc?.opening_batch_id) throw new HttpError(409, 'Los saldos iniciales se corrigen desde Saldos iniciales');
    if (!doc) throw new HttpError(404, 'Documento no encontrado.');
    const auditBefore = boundedAuditPayload({ ...docSnapshot('sales_docs', doc.id, req.cid), derived: derivedSnapshot(req.cid, [MOVE_REF[type], 'sales'].filter(Boolean).map((refType) => ({ refType, refId: doc.id }))) });
    assertPeriodOpen(req.cid, doc.date);
    if (doc.status === 'void') throw new HttpError(400, 'El documento ya está anulado.');
    if (type === 'invoice') {
      const pay = get(
        `SELECT 1 FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.sales_doc_id=? AND p.status<>'void'`, doc.id);
      if (pay) throw new HttpError(400, 'La factura tiene pagos registrados. Anula primero los pagos.');
      if (get('SELECT 1 FROM advance_applications WHERE sales_doc_id=?', doc.id))
        throw new HttpError(400, 'La factura tiene anticipos aplicados. Deshaz las aplicaciones primero.');
      const relatedNotes = get(`SELECT 1 FROM sales_docs WHERE related_id=? AND doc_type IN ('credit_note','sales_debit_note') AND status<>'void'`, doc.id);
      if (relatedNotes) throw new HttpError(400, 'La factura tiene notas asociadas activas. Anúlalas primero.');
    }
    if (type === 'sales_debit_note') {
      const pay = get(`SELECT 1 FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.sales_doc_id=? AND p.status<>'void'
        UNION SELECT 1 FROM advance_applications WHERE sales_doc_id=?`, doc.id, doc.id);
      if (pay) throw new HttpError(400, 'La nota de débito tiene pagos o anticipos aplicados. Deshazlos antes de anular.');
    }
    if (type === 'remission' && doc.status === 'closed') throw new HttpError(400, 'El conduce ya fue facturado; anula la factura.');
    if (MOVE_REF[type]) removeMovements(req.cid, MOVE_REF[type], doc.id);
    run(`UPDATE sales_docs SET status='void', void_reason=? WHERE id=?`, req.body?.reason || null, doc.id);
    if (['credit_note', 'sales_debit_note'].includes(type) && doc.related_id) recalcSalesDoc(doc.related_id);
    if (type === 'invoice') syncInvoicePoints(req.cid, doc.id, req.user.id);
    if (type === 'credit_note' && doc.related_id) syncInvoicePoints(req.cid, doc.related_id, req.user.id);
    post(req.cid, 'sales', doc.id);
    if (!/^E\d{2}/.test(doc.number || '')) auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'voided', entity: 'sales_doc', entityId: doc.id,
      before: auditBefore,
      after: boundedAuditPayload({ ...docSnapshot('sales_docs', doc.id, req.cid), derived: derivedSnapshot(req.cid, [MOVE_REF[type], 'sales'].filter(Boolean).map((refType) => ({ refType, refId: doc.id }))) }) });
  });
  res.json(loadDoc(req.cid, req.params.id));
}));

sales.delete('/:type/:id', h((req, res) => {
  const type = checkType(req.params.type);
  const doc = get('SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type=?', req.params.id, req.cid, type);
  if (doc?.opening_batch_id) throw new HttpError(409, 'Los saldos iniciales se corrigen desde Saldos iniciales');
  if (!doc) throw new HttpError(404, 'Documento no encontrado.');
  if (doc.status !== 'draft' && type !== 'quote' && type !== 'order' && !(type === 'remission' && doc.status === 'void'))
    throw new HttpError(400, 'Solo se pueden eliminar borradores, cotizaciones u órdenes. Anula el documento en su lugar.');
  run('DELETE FROM sales_docs WHERE id=?', doc.id);
  res.json({ ok: true });
}));
