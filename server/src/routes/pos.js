import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { addDays, h, HttpError, recalcSalesDoc, round2, today } from '../lib.js';
import { createSalesDoc } from './sales.js';
import { createPayment } from './money.js';
import { post } from '../ledger.js';
import { emailSalesDocHandler, shareSalesDocHandler } from './delivery.js';
import { requireAdmin } from './auth.js';
import { applyCustomerAdvances, applyPromotions, enforceSaleControls, posSettings, requireSupervisor } from './pos-extra.js';
import { assertValidIdentification, FISCAL_BUYER_PREFIXES } from '../dgii.js';
import { idempotent } from '../idempotency.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';

export const pos = Router();

const METHODS = ['cash', 'card', 'transfer'];

function positive(v, label = 'El monto') {
  const n = round2(Number(v));
  if (!(n > 0)) throw new HttpError(400, `${label} debe ser mayor que cero.`);
  return n;
}

const register = (cid, id) => (id == null ? null : get('SELECT * FROM pos_registers WHERE id=? AND company_id=?', id, cid));

/** Cuenta bancaria de la caja según el método de pago. */
const accountFor = (r, method) =>
  method === 'card' ? r.card_account_id || r.cash_account_id
    : method === 'transfer' ? r.transfer_account_id || r.cash_account_id
      : r.cash_account_id;

function loadShift(cid, id) {
  const s = get(
    `SELECT s.*, r.name register_name, u.name user_name FROM pos_shifts s
     JOIN pos_registers r ON r.id=s.register_id JOIN users u ON u.id=s.user_id
     WHERE s.id=? AND s.company_id=?`, id, cid);
  if (!s) throw new HttpError(404, 'Turno no encontrado.');
  return s;
}

/** Turno abierto sobre el que el usuario puede operar (el cajero solo el suyo). */
function openShift(req, id) {
  const s = loadShift(req.cid, id);
  if (s.status !== 'open') throw new HttpError(400, 'El turno está cerrado.');
  if (req.user.role === 'cashier' && s.user_id !== req.user.id) throw new HttpError(403, 'El turno pertenece a otro cajero.');
  return s;
}

function totals(cid, s) {
  const by_method = { cash: 0, card: 0, transfer: 0 };
  const rows = all(
    `SELECT p.method, SUM(a.amount) amount FROM payments p
     JOIN payment_allocations a ON a.payment_id=p.id JOIN sales_docs d ON d.id=a.sales_doc_id
     WHERE p.company_id=? AND p.shift_id=? AND p.direction='in' AND p.status<>'void' AND d.doc_type='invoice'
     GROUP BY p.method`, cid, s.id);
  for (const p of rows) by_method[p.method] = round2(p.amount);
  const sales = get(
    `SELECT COUNT(*) sales_count, COALESCE(SUM(total),0) sales_total FROM sales_docs
     WHERE company_id=? AND shift_id=? AND doc_type='invoice' AND status<>'void'`, cid, s.id);
  const refunds = get(
    `SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(CASE WHEN method='cash' THEN amount END),0) cash
     FROM payments WHERE company_id=? AND shift_id=? AND direction='out' AND status<>'void'`, cid, s.id);
  const moves = get(
    `SELECT COALESCE(SUM(CASE WHEN type='in' THEN amount END),0) cash_in, COALESCE(SUM(CASE WHEN type='out' THEN amount END),0) cash_out
     FROM pos_cash_moves WHERE shift_id=?`, s.id);
  return {
    sales_count: sales.sales_count, sales_total: round2(sales.sales_total), by_method,
    refunds_total: round2(refunds.total), refunds_cash: round2(refunds.cash),
    cash_in: round2(moves.cash_in), cash_out: round2(moves.cash_out),
    expected_cash: round2(s.opening_amount + by_method.cash - refunds.cash + moves.cash_in - moves.cash_out),
  };
}

function shiftPayload(cid, id) {
  const s = loadShift(cid, id);
  return {
    ...s, register: register(cid, s.register_id), totals: totals(cid, s),
    cash_moves: all('SELECT * FROM pos_cash_moves WHERE shift_id=? ORDER BY id', s.id),
  };
}

// ---------- Cajas ----------

pos.get('/registers', h((req, res) => {
  const cap = listHardCap();
  const total = get('SELECT COUNT(*) count FROM pos_registers WHERE company_id=?', req.cid).count;
  const rows = all(
    `SELECT r.*, w.name warehouse_name, ca.name cash_account_name, t.name template_name, c.name default_contact_name,
       (SELECT json_object('id', s.id, 'user_name', u.name, 'opened_at', s.opened_at) FROM pos_shifts s JOIN users u ON u.id=s.user_id
        WHERE s.register_id=r.id AND s.status='open' ORDER BY s.id LIMIT 1) open_shift
     FROM pos_registers r LEFT JOIN warehouses w ON w.id=r.warehouse_id LEFT JOIN bank_accounts ca ON ca.id=r.cash_account_id
     LEFT JOIN number_templates t ON t.id=r.template_id LEFT JOIN contacts c ON c.id=r.default_contact_id
     WHERE r.company_id=? ORDER BY r.id LIMIT ?`, req.cid, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/pos/registers', companyId: req.cid, limit: cap });
  res.json(rows.map((r) => ({ ...r, open_shift: r.open_shift ? JSON.parse(r.open_shift) : null })));
}));

/** Contacto "Consumidor final" de la empresa (se crea si no existe). */
function finalConsumer(cid) {
  const c = get(`SELECT id FROM contacts WHERE company_id=? AND name='Consumidor final' AND is_client=1 ORDER BY id LIMIT 1`, cid);
  return c ? c.id : insert('contacts', { company_id: cid, name: 'Consumidor final', id_type: 'Cédula', is_client: 1, is_provider: 0 });
}

function saveRegister(req, id) {
  const b = req.body || {};
  if (!b.name || !b.cash_account_id) throw new HttpError(400, 'Nombre y cuenta de caja son obligatorios.');
  const ref = (table, v, label, extra = '') => {
    if (v && !get(`SELECT 1 FROM ${table} WHERE id=? AND company_id=?${extra}`, v, req.cid)) throw new HttpError(400, `${label} inválido.`);
    return v || null;
  };
  const data = {
    name: b.name,
    warehouse_id: ref('warehouses', b.warehouse_id, 'Almacén'),
    cash_account_id: ref('bank_accounts', b.cash_account_id, 'Cuenta de caja'),
    card_account_id: ref('bank_accounts', b.card_account_id, 'Cuenta de tarjeta'),
    transfer_account_id: ref('bank_accounts', b.transfer_account_id, 'Cuenta de transferencias'),
    template_id: ref('number_templates', b.template_id, 'Comprobante', ` AND doc_type='invoice'`),
    default_contact_id: ref('contacts', b.default_contact_id, 'Cliente') || finalConsumer(req.cid),
    active: b.active === undefined ? 1 : Number(!!b.active),
  };
  if (!id) return insert('pos_registers', { company_id: req.cid, ...data });
  if (!register(req.cid, id)) throw new HttpError(404, 'Caja no encontrada.');
  run(
    `UPDATE pos_registers SET name=?, warehouse_id=?, cash_account_id=?, card_account_id=?, transfer_account_id=?, template_id=?,
      default_contact_id=?, active=? WHERE id=? AND company_id=?`, ...Object.values(data), id, req.cid);
  return id;
}

pos.post('/registers', requireAdmin, h((req, res) => res.status(201).json(register(req.cid, saveRegister(req)))));
pos.put('/registers/:id', requireAdmin, h((req, res) => res.json(register(req.cid, saveRegister(req, Number(req.params.id))))));

// ---------- Turnos ----------

pos.get('/shifts/current', h((req, res) => {
  const s = get(`SELECT id FROM pos_shifts WHERE company_id=? AND user_id=? AND status='open' ORDER BY id DESC LIMIT 1`, req.cid, req.user.id);
  res.json(s ? shiftPayload(req.cid, s.id) : null);
}));

pos.post('/shifts', h((req, res) => {
  const b = req.body || {};
  const r = register(req.cid, b.register_id);
  if (!r || !r.active) throw new HttpError(400, 'Caja inválida o inactiva.');
  if (get(`SELECT 1 FROM pos_shifts WHERE company_id=? AND register_id=? AND status='open'`, req.cid, r.id))
    throw new HttpError(409, 'La caja ya tiene un turno abierto.');
  if (get(`SELECT 1 FROM pos_shifts WHERE company_id=? AND user_id=? AND status='open'`, req.cid, req.user.id))
    throw new HttpError(409, 'Ya tienes un turno abierto en otra caja.');
  const amount = round2(Number(b.opening_amount) || 0);
  if (amount < 0) throw new HttpError(400, 'La base inicial no puede ser negativa.');
  const id = insert('pos_shifts', { company_id: req.cid, register_id: r.id, user_id: req.user.id, opening_amount: amount, status: 'open' });
  res.status(201).json(shiftPayload(req.cid, id));
}));

pos.get('/shifts', h((req, res) => {
  let sql = `SELECT s.*, r.name register_name, u.name user_name,
      (SELECT COUNT(*) FROM sales_docs d WHERE d.shift_id=s.id AND d.doc_type='invoice' AND d.status<>'void') sales_count,
      (SELECT COALESCE(SUM(total),0) FROM sales_docs d WHERE d.shift_id=s.id AND d.doc_type='invoice' AND d.status<>'void') sales_total
    FROM pos_shifts s JOIN pos_registers r ON r.id=s.register_id JOIN users u ON u.id=s.user_id WHERE s.company_id=?`;
  const p = [req.cid];
  const { register_id, status, from, to } = req.query;
  if (req.user.role === 'cashier') { sql += ' AND s.user_id=?'; p.push(req.user.id); }
  if (register_id) { sql += ' AND s.register_id=?'; p.push(register_id); }
  if (status) { sql += ' AND s.status=?'; p.push(status); }
  if (from) { sql += ' AND date(s.opened_at)>=?'; p.push(from); }
  if (to) { sql += ' AND date(s.opened_at)<=?'; p.push(to); }
  res.json(all(sql + ' ORDER BY s.id DESC LIMIT 500', ...p));
}));

pos.get('/shifts/:id', h((req, res) => {
  const s = loadShift(req.cid, req.params.id);
  if (req.user.role === 'cashier' && s.user_id !== req.user.id) throw new HttpError(403, 'El turno pertenece a otro cajero.');
  res.json(shiftPayload(req.cid, s.id));
}));

pos.post('/shifts/:id/close', h((req, res) => {
  const s = openShift(req, req.params.id);
  const t = totals(req.cid, s);
  const counted = round2(Number(req.body?.counted_cash) || 0);
  const diff = round2(counted - t.expected_cash);
  tx(() => {
    run(
      `UPDATE pos_shifts SET status='closed', closed_at=datetime('now'), closed_by=?, expected_cash=?, counted_cash=?, difference=?, notes=?
       WHERE id=?`, req.user.id, t.expected_cash, counted, diff, req.body?.notes || null, s.id);
    if (!diff) return;
    // Sobrante o faltante: movimiento en la caja contra otros ingresos / otros gastos
    const tid = insert('bank_transactions', {
      company_id: req.cid, account_id: register(req.cid, s.register_id).cash_account_id, date: today(), amount: diff,
      description: `${diff > 0 ? 'Sobrante' : 'Faltante'} en cierre de ${s.register_name}`, ref_type: 'manual',
    });
    post(req.cid, 'bank_tx', tid);
  });
  res.json(shiftPayload(req.cid, s.id));
}));

pos.post('/shifts/:id/cash-moves', h((req, res) => {
  const s = openShift(req, req.params.id);
  const b = req.body || {};
  if (!['in', 'out'].includes(b.type)) throw new HttpError(400, 'Tipo de movimiento inválido.');
  const amount = positive(b.amount);
  const reason = String(b.reason || '').trim() || (b.type === 'in' ? 'Ingreso de efectivo' : 'Retiro de efectivo');
  const r = register(req.cid, s.register_id);
  const id = tx(() => {
    const tid = insert('bank_transactions', {
      company_id: req.cid, account_id: r.cash_account_id, date: today(), amount: b.type === 'in' ? amount : -amount,
      description: `${s.register_name}: ${reason}`, ref_type: 'manual',
    });
    post(req.cid, 'bank_tx', tid);
    return insert('pos_cash_moves', {
      company_id: req.cid, shift_id: s.id, type: b.type, amount, reason, bank_transaction_id: tid, created_by: req.user.id,
    });
  });
  res.status(201).json(get('SELECT * FROM pos_cash_moves WHERE id=?', id));
}));

// ---------- Catálogo y clientes ----------

/** Unidades que se venden por peso, volumen o longitud (admiten cantidades decimales). */
const FRACTIONAL_UNIT = /^(kg|kilo|lb|libra|gr|gramo|onza|oz|lt|litro|gal|galon|galón|mt|metro|quintal|qq)/i;

/** Combos que se pueden armar con el inventario actual de sus componentes. */
function kitAvailable(kitId) {
  const rows = all(`SELECT k.quantity need, i.quantity have, i.track_inventory track FROM kit_components k JOIN items i ON i.id=k.item_id WHERE k.kit_id=?`, kitId);
  const counts = rows.filter((r) => r.track && r.need > 0).map((r) => Math.floor(Math.max(0, r.have) / r.need));
  return counts.length ? Math.min(...counts) : 9999;
}

export function itemRow(cid, it) {
  let ids = [];
  try { ids = JSON.parse(it.tax_ids || '[]'); } catch { /* formato inválido */ }
  if (!ids.length && it.tax_id) ids = [it.tax_id];
  const tax_rate = ids.length
    ? get(`SELECT COALESCE(SUM(percentage),0) r FROM taxes WHERE company_id=? AND id IN (${ids.map(() => '?').join(',')})`, cid, ...ids).r
    : 0;
  return {
    id: it.id, name: it.name, reference: it.reference, barcode: it.barcode, price: it.price, price_includes_tax: it.price_includes_tax,
    tax_ids: ids, tax_rate, category_id: it.category_id, quantity: it.quantity, track_inventory: it.track_inventory,
    allow_negative: it.allow_negative, unit: it.unit, thumb: it.thumb,
    fractional: FRACTIONAL_UNIT.test(String(it.unit || '')) ? 1 : 0,
    price_tiers: all('SELECT min_quantity, max_quantity, price FROM item_price_tiers WHERE item_id=? AND company_id=? ORDER BY min_quantity ASC', it.id, cid),
    ...(it.type === 'kit' ? { is_kit: 1, track_inventory: 1, quantity: kitAvailable(it.id) } : {}),
  };
}

pos.get('/catalog', h((req, res) => {
  if (!register(req.cid, req.query.register_id)) throw new HttpError(400, 'Caja inválida.');
  res.json({
    categories: all('SELECT id, name FROM item_categories WHERE company_id=? ORDER BY name', req.cid),
    items: all(`SELECT * FROM items WHERE company_id=? AND active=1 AND has_variants=0 ORDER BY name`, req.cid).map((i) => itemRow(req.cid, i)),
    templates: all(
      `SELECT id, name, prefix, is_fiscal, is_default FROM number_templates WHERE company_id=? AND doc_type='invoice' AND active=1
       ORDER BY is_default DESC, id`, req.cid),
  });
}));

pos.get('/items/lookup', h((req, res) => {
  const code = String(req.query.code || '').trim();
  const it = code && get(
    `SELECT * FROM items WHERE company_id=? AND active=1 AND has_variants=0 AND (barcode=? OR reference=?) LIMIT 1`, req.cid, code, code);
  if (!it) throw new HttpError(404, 'Ítem no encontrado.');
  res.json(itemRow(req.cid, it));
}));

const CONTACT_COLS = 'id, name, identification, id_type, default_template_id, price_list_id';

pos.get('/contacts', h((req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  res.json(all(
    `SELECT ${CONTACT_COLS} FROM contacts WHERE company_id=? AND active=1 AND is_client=1
     AND (name LIKE ? OR COALESCE(identification,'') LIKE ?) ORDER BY name LIMIT 30`, req.cid, q, q));
}));

pos.post('/contacts', h((req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) throw new HttpError(400, 'El nombre del cliente es obligatorio.');
  if (String(b.identification || '').trim()) assertValidIdentification(b.identification, b.id_type || 'RNC');
  // Datos opcionales completados por la consulta de RNC (dirección y teléfono de la empresa).
  const optional = (value, max) => { const v = String(value ?? '').trim(); return v ? v.slice(0, max) : null; };
  const id = insert('contacts', {
    company_id: req.cid, name, identification: b.identification || null, id_type: b.id_type || 'RNC', is_client: 1, is_provider: 0,
    address: optional(b.address, 200), city: optional(b.city, 80), phone: optional(b.phone, 30),
  });
  res.status(201).json(get(`SELECT ${CONTACT_COLS} FROM contacts WHERE id=?`, id));
}));

// ---------- Ventas ----------

/** Cobro de una venta del POS. Lo usan /pos/sales y el cobro de cuentas de hostelería (NM6). */
export function createPosSale(req, b) {
  if (['loyalty_points', 'redeem_points', 'points_discount'].some((key) => b[key] != null))
    throw new HttpError(400, 'El canje de puntos en POS no está habilitado; no se aplicó ningún descuento.');
  const s = openShift(req, b.shift_id);
  const r = register(req.cid, s.register_id);
  const cfg = posSettings(req.cid);
  const credit = !!b.credit;
  const advanceUse = round2(Number(b.advance_amount) || 0);
  if (!credit && !advanceUse && (!Array.isArray(b.payments) || !b.payments.length)) throw new HttpError(400, 'Agrega los pagos de la venta.');
  const payments = (Array.isArray(b.payments) ? b.payments : []).filter((p) => Number(p.amount) > 0).map((p) => {
    if (!METHODS.includes(p.method)) throw new HttpError(400, 'Método de pago inválido.');
    return { method: p.method, amount: positive(p.amount, 'El pago'), reference: p.reference || null };
  });
  const paid = round2(payments.reduce((t, p) => t + p.amount, 0) + advanceUse);
  const cashApplied = round2(payments.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0));
  const tendered = b.cash_tendered == null ? null : round2(Number(b.cash_tendered));
  if (tendered != null && tendered + 0.005 < cashApplied) throw new HttpError(400, 'El efectivo recibido es menor que el efectivo aplicado.');
  const contactId = b.contact_id || r.default_contact_id;
  const contact = get('SELECT * FROM contacts WHERE id=? AND company_id=?', contactId, req.cid);
  if (!contact) throw new HttpError(400, 'Selecciona un cliente.');
  const isDefaultContact = contact.id === r.default_contact_id;
  const manualLines = Array.isArray(b.lines) ? b.lines : [];
  enforceSaleControls(req, manualLines, b.auth_token, contact);
  if ((credit || advanceUse) && isDefaultContact) throw new HttpError(400, 'Selecciona un cliente identificado para vender a crédito o usar su crédito a favor.');
  if (credit && !cfg.allow_credit) throw new HttpError(403, 'La venta a crédito no está habilitada en el punto de venta.');
  // Comprobante: el elegido, el de la caja, el del cliente o el predeterminado
  const templateId = b.template_id || r.template_id || contact.default_template_id
    || get(`SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND active=1 ORDER BY is_default DESC, id LIMIT 1`, req.cid)?.id;
  const template = get(`SELECT * FROM number_templates WHERE id=? AND company_id=? AND doc_type='invoice' AND active=1`, templateId, req.cid);
  if (!template) throw new HttpError(400, 'La numeración de factura no existe o está inactiva.');
  // Comprobantes fiscales: exige un cliente con RNC o cédula, no el consumidor final.
  if (FISCAL_BUYER_PREFIXES.has(String(template.prefix || '').slice(0, 3)) && (isDefaultContact || !contact.identification))
    throw new HttpError(400, 'El comprobante de crédito fiscal requiere un cliente con RNC o cédula.');

  const id = tx(() => {
    const docId = createSalesDoc(req.cid, req.user.id, 'invoice', {
      contact_id: contact.id, template_id: templateId, warehouse_id: r.warehouse_id, shift_id: s.id, lines: applyPromotions(req.cid, manualLines), notes: b.notes,
      payment_method: credit ? 'credit' : 'cash', due_date: credit ? addDays(today(), contact.payment_term_days || 30) : today(),
      override_credit: b.override_credit === true,
    }, { ip: req.ip, user: req.user, creditPaid: paid });
    run('UPDATE sales_docs SET shift_id=?, cash_tendered=? WHERE id=?', s.id, tendered, docId);
    const doc = get('SELECT total FROM sales_docs WHERE id=?', docId);
    if (credit) {
      if (paid > doc.total + 0.005) throw new HttpError(400, 'Los pagos superan el total de la venta.');
      const pending = round2(doc.total - paid);
    } else if (Math.abs(paid - doc.total) > 0.005) {
      throw new HttpError(400, paid < doc.total ? 'Los pagos no cubren el total de la venta.' : 'Los pagos superan el total de la venta.');
    }
    for (const p of payments) {
      createPayment(req.cid, req.user.id, 'in', {
        contact_id: contact.id, account_id: accountFor(r, p.method), date: today(), method: p.method, shift_id: s.id,
        notes: p.reference, allocations: [{ doc_id: docId, amount: p.amount }],
      });
    }
    if (advanceUse > 0) applyCustomerAdvances(req.cid, req.user.id, contact.id, docId, advanceUse);
    return docId;
  });
  const d = get('SELECT number, total, paid FROM sales_docs WHERE id=?', id);
  return { invoice_id: id, number: d.number, total: d.total, balance: round2(d.total - d.paid), change: tendered == null ? 0 : round2(Math.max(0, tendered - cashApplied)) };
}
pos.post('/sales', idempotent(), h((req, res) => res.status(201).json(createPosSale(req, req.body || {}))));

pos.get('/shifts/:id/sales', h((req, res) => {
  const s = loadShift(req.cid, req.params.id);
  if (req.user.role === 'cashier' && s.user_id !== req.user.id) throw new HttpError(403, 'El turno pertenece a otro cajero.');
  const cap = listHardCap();
  const total = get("SELECT COUNT(*) count FROM sales_docs WHERE company_id=? AND shift_id=? AND doc_type='invoice'", req.cid, s.id).count;
  const rows = all(
    `SELECT d.id, d.number, d.date, d.created_at, c.name contact_name, d.total, d.status,
       COALESCE((SELECT SUM(n.total) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void'),0) returned_total
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.shift_id=? AND d.doc_type='invoice' ORDER BY d.id DESC LIMIT ?`, req.cid, s.id, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/pos/shifts/:id/sales', companyId: req.cid, limit: cap });
  res.json(rows);
}));

/** Cantidad ya devuelta de una línea (por ítem, en notas de crédito activas de la factura). */
const returnedQty = (invoiceId, itemId) => get(
  `SELECT COALESCE(SUM(l.quantity),0) n FROM sales_doc_lines l JOIN sales_docs n ON n.id=l.doc_id
   WHERE n.related_id=? AND n.doc_type='credit_note' AND n.status<>'void' AND l.item_id IS ?`, invoiceId, itemId).n;

pos.get('/sales/:id/ticket', h((req, res) => {
  const d = get(
    `SELECT d.*, c.name contact_name, c.identification contact_identification, c.phone contact_phone, c.email contact_email, u.name cashier_name, r.name register_name,
       t.name template_name, t.valid_until
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     LEFT JOIN pos_shifts s ON s.id=d.shift_id LEFT JOIN users u ON u.id=s.user_id LEFT JOIN pos_registers r ON r.id=s.register_id
     LEFT JOIN number_templates t ON t.id=d.template_id
     WHERE d.id=? AND d.company_id=? AND d.doc_type='invoice'`, req.params.id, req.cid);
  if (!d) throw new HttpError(404, 'Venta no encontrada.');
  const company = get('SELECT name, rnc, address, phone FROM companies WHERE id=?', req.cid);
  const payments = all(
    `SELECT p.method, a.amount FROM payments p JOIN payment_allocations a ON a.payment_id=p.id
     WHERE a.sales_doc_id=? AND p.direction='in' AND p.status<>'void'`, d.id);
  const cashPaid = payments.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0);
  const lines = all(
    `SELECT l.id, l.item_id, i.name item_name, l.description, l.quantity, l.price, l.total FROM sales_doc_lines l
     LEFT JOIN items i ON i.id=l.item_id WHERE l.doc_id=? ORDER BY l.id`, d.id)
    .map((l) => ({ ...l, description: l.description || l.item_name, returned_quantity: returnedQty(d.id, l.item_id) }));
  res.json({
    company, register_name: d.register_name, cashier_name: d.cashier_name,
    doc: {
      contact_phone: d.contact_phone, contact_email: d.contact_email, balance: round2(d.total - d.paid), id: d.id, number: d.number, date: d.date, created_at: d.created_at, status: d.status, contact_name: d.contact_name,
      contact_identification: d.contact_identification, subtotal: d.subtotal, discount: d.discount, tax: d.tax, total: d.total,
      valid_until: d.valid_until,
    },
    lines, payments, change: d.cash_tendered == null ? 0 : round2(Math.max(0, d.cash_tendered - cashPaid)), ncf_type_label: d.template_name,
  });
}));

// ---------- Devoluciones ----------

pos.post('/returns', idempotent(), h((req, res) => {
  const b = req.body || {};
  const s = openShift(req, b.shift_id);
  const inv = get(`SELECT * FROM sales_docs WHERE id=? AND company_id=? AND doc_type='invoice'`, b.invoice_id, req.cid);
  if (!inv || !inv.shift_id) throw new HttpError(400, 'La factura no pertenece al punto de venta.');
  if (inv.status === 'void') throw new HttpError(400, 'La factura está anulada.');
  if (!Array.isArray(b.lines) || !b.lines.length) throw new HttpError(400, 'Indica los productos a devolver.');
  if (posSettings(req.cid).pin_returns) requireSupervisor(req, 'return', b.auth_token);
  const method = b.refund_method || 'cash';
  if (!METHODS.includes(method)) throw new HttpError(400, 'Método de reembolso inválido.');
  const lines = b.lines.filter((x) => Number(x.quantity) > 0).map((x) => {
    const line = get('SELECT * FROM sales_doc_lines WHERE id=? AND doc_id=?', x.line_id, inv.id);
    if (!line) throw new HttpError(400, 'Línea inválida.');
    const q = Number(x.quantity);
    if (q > line.quantity - returnedQty(inv.id, line.item_id) + 0.0001)
      throw new HttpError(400, `La cantidad a devolver de "${line.description}" supera lo vendido.`);
    let tax_ids = [];
    try { tax_ids = JSON.parse(line.taxes || '[]').map((t) => t.tax_id); } catch { /* formato inválido */ }
    if (!tax_ids.length && line.tax_id) tax_ids = [line.tax_id];
    return { item_id: line.item_id, description: line.description, quantity: q, price: line.price, discount_pct: line.discount_pct, tax_ids };
  });
  if (!lines.length) throw new HttpError(400, 'Indica los productos a devolver.');
  const r = register(req.cid, s.register_id);
  const id = tx(() => {
    // La NC repone inventario y revierte la venta; el reembolso sale de la caja del turno
    const cn = createSalesDoc(req.cid, req.user.id, 'credit_note', {
      contact_id: inv.contact_id, related_id: inv.id, warehouse_id: inv.warehouse_id, lines, pos_refund: true,
      notes: b.reason || 'Devolución en punto de venta',
    }, { ip: req.ip });
    run('UPDATE sales_docs SET shift_id=? WHERE id=?', s.id, cn);
    const credit = get('SELECT number, total FROM sales_docs WHERE id=?', cn);
    createPayment(req.cid, req.user.id, 'out', {
      contact_id: inv.contact_id, account_id: accountFor(r, method), date: today(), method, shift_id: s.id,
      notes: `Reembolso ${credit.number || ''}`.trim(), allocations: [{ refund_doc_id: cn, amount: credit.total }],
    });
    recalcSalesDoc(inv.id);
    return cn;
  });
  const out = get('SELECT id, number, total FROM sales_docs WHERE id=?', id);
  res.status(201).json({ credit_note_id: out.id, number: out.number, total: out.total });
}));

// ---------- Enviar el ticket (el cajero no tiene acceso a /api/sales) ----------
function posInvoiceOnly(req, res, next, handler) {
  const d = get(`SELECT d.id, s.user_id FROM sales_docs d JOIN pos_shifts s ON s.id=d.shift_id WHERE d.id=? AND d.company_id=? AND d.doc_type='invoice'`, req.params.id, req.cid);
  if (!d) return next(new HttpError(404, 'Venta no encontrada.'));
  if (req.user.role === 'cashier' && d.user_id !== req.user.id) return next(new HttpError(403, 'La venta pertenece a otro cajero.'));
  req.params.type = 'invoice';
  return handler(req, res, next);
}
pos.post('/sales/:id/share', (req, res, next) => posInvoiceOnly(req, res, next, shareSalesDocHandler));
pos.post('/sales/:id/email', (req, res, next) => posInvoiceOnly(req, res, next, emailSalesDocHandler));

// ---------- Reporte X (turno abierto) / Z (turno cerrado) ----------
pos.get('/shifts/:id/report', h((req, res) => {
  const s = loadShift(req.cid, req.params.id);
  if (req.user.role === 'cashier' && s.user_id !== req.user.id) throw new HttpError(403, 'El turno pertenece a otro cajero.');
  const t = totals(req.cid, s);
  const docs = `FROM sales_docs d WHERE d.company_id=? AND d.shift_id=? AND d.doc_type='invoice' AND d.status<>'void'`;
  const agg = get(`SELECT COUNT(*) n, COALESCE(SUM(d.subtotal),0) subtotal, COALESCE(SUM(d.discount),0) discount, COALESCE(SUM(d.tax),0) tax, COALESCE(SUM(d.total),0) total,
      COALESCE(SUM(CASE WHEN d.payment_method='credit' THEN d.total-d.paid END),0) credit_pending, COUNT(CASE WHEN d.payment_method='credit' THEN 1 END) credit_count ${docs}`, req.cid, s.id);
  const voided = get(`SELECT COUNT(*) n FROM sales_docs WHERE company_id=? AND shift_id=? AND doc_type='invoice' AND status='void'`, req.cid, s.id).n;
  const advance = get(`SELECT COALESCE(SUM(a.amount),0) v FROM advance_applications a JOIN sales_docs d ON d.id=a.sales_doc_id WHERE d.company_id=? AND d.shift_id=?`, req.cid, s.id).v;
  const products = all(`SELECT COALESCE(NULLIF(l.description,''), i.name, 'Producto') name, SUM(l.quantity) qty, SUM(l.total) total
    FROM sales_doc_lines l JOIN sales_docs d ON d.id=l.doc_id LEFT JOIN items i ON i.id=l.item_id
    WHERE d.company_id=? AND d.shift_id=? AND d.doc_type='invoice' AND d.status<>'void' GROUP BY COALESCE(l.item_id, l.description) ORDER BY total DESC LIMIT 10`, req.cid, s.id);
  const hours = all(`SELECT CAST(strftime('%H', d.created_at, 'localtime') AS INTEGER) hour, COUNT(*) n, SUM(d.total) total ${docs} GROUP BY hour ORDER BY hour`, req.cid, s.id);
  const authorizations = all('SELECT action, COUNT(*) n FROM pos_authorizations WHERE company_id=? AND shift_id=? GROUP BY action', req.cid, s.id);
  res.json({
    kind: s.status === 'open' ? 'X' : 'Z', shift: { id: s.id, register_name: s.register_name, user_name: s.user_name, opened_at: s.opened_at, closed_at: s.closed_at, opening_amount: s.opening_amount, counted_cash: s.counted_cash, difference: s.difference },
    sales: { count: agg.n, subtotal: round2(agg.subtotal), discount: round2(agg.discount), tax: round2(agg.tax), total: round2(agg.total), average: agg.n ? round2(agg.total / agg.n) : 0, voided, credit_count: agg.credit_count, credit_pending: round2(agg.credit_pending), advance_applied: round2(advance) },
    totals: t, products: products.map((x) => ({ ...x, qty: round2(x.qty), total: round2(x.total) })), hours: hours.map((x) => ({ ...x, total: round2(x.total) })), authorizations,
  });
}));

// Deshabilitado hasta implementar idempotencia por venta y resolución de conflictos.
pos.post('/sync-offline', h(() => {
  throw new HttpError(503, 'La sincronización sin conexión no está habilitada.');
}));
