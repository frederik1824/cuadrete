import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { h, HttpError, round2, computeLines } from '../lib.js';
import { boundedNumber } from '../module-validation.js';
import { auditLog } from '../audit-log.js';
import { idempotent } from '../idempotency.js';
import { companyModules } from '../modules.js';
import { createPosSale, itemRow } from './pos.js';
import { requireAdmin } from './auth.js';

// NM6: motor común de restaurante y bar. Una ORDEN es operativa (sin NCF, asiento ni inventario);
// solo al COBRAR se llama al POS actual (createPosSale), que factura, contabiliza y descuenta inventario una vez.
export const hospitality = Router();

const KINDS = { restaurant: 'hospitality_restaurant', bar: 'hospitality_bar' };
const idOf = (v, label) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(404, `${label} no encontrado.`); return n; };
function text(v, label, max, { required = false } = {}) {
  const t = v == null ? '' : String(v).trim();
  if (required && !t) throw new HttpError(400, `${label} es obligatorio.`);
  if (t.length > max) throw new HttpError(400, `${label} admite hasta ${max} caracteres.`);
  return t || null;
}
const log = (req, action, entityId, before, after) => auditLog(req.cid, { userId: req.user.id, ip: req.ip, action, entity: 'hosp_order', entityId, before, after });
const kindEnabled = (cid, kind) => !!companyModules(cid)[KINDS[kind]];

function loadOrder(cid, id, { version, open = true } = {}) {
  const o = get('SELECT * FROM hosp_orders WHERE id=? AND company_id=?', idOf(id, 'Orden'), cid);
  if (!o) throw new HttpError(404, 'Orden no encontrada.');
  if (open && o.status !== 'open') throw new HttpError(409, 'La orden ya no está abierta.');
  // Bloqueo optimista: si otro usuario cambió la orden, el cliente debe recargarla.
  if (version != null && Number(version) !== o.version) throw new HttpError(409, 'La orden cambió mientras la editabas. Recárgala.');
  return o;
}
const touch = (cid, order) => run('UPDATE hosp_orders SET version=version+1 WHERE id=? AND company_id=?', order.id, cid);
const linesOf = (cid, orderId) => all('SELECT * FROM hosp_order_lines WHERE company_id=? AND order_id=? ORDER BY id', cid, orderId);
const withLines = (cid, o) => ({ ...o, table_name: o.table_id ? get('SELECT name FROM hosp_tables WHERE id=? AND company_id=?', o.table_id, cid)?.name || null : null, lines: linesOf(cid, o.id), tickets: all('SELECT * FROM hosp_tickets WHERE company_id=? AND order_id=? ORDER BY id', cid, o.id).map((t) => ({ ...t, lines: JSON.parse(t.lines_json) })) });
const legalTipOn = (cid) => get('SELECT legal_tip FROM hosp_settings WHERE company_id=?', cid)?.legal_tip === 1;

// ---------- Ajustes, salones y mesas ----------
hospitality.get('/settings', h((req, res) => res.json({ legal_tip: legalTipOn(req.cid), modules: { restaurant: kindEnabled(req.cid, 'restaurant'), bar: kindEnabled(req.cid, 'bar') } })));
hospitality.put('/settings', requireAdmin, h((req, res) => {
  const on = req.body?.legal_tip === true ? 1 : 0;
  tx(() => {
    run(`INSERT INTO hosp_settings(company_id, legal_tip, updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(company_id) DO UPDATE SET legal_tip=excluded.legal_tip, updated_at=excluded.updated_at`, req.cid, on);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'hospitality.legal_tip_setting', entity: 'hosp_settings', entityId: req.cid, after: { legal_tip: on } });
  });
  res.json({ legal_tip: !!on });
}));

hospitality.get('/layout', h((req, res) => {
  const open = all(`SELECT o.id, o.table_id, o.guests, o.version, u.name waiter_name,
      (SELECT COUNT(*) FROM hosp_order_lines l WHERE l.company_id=o.company_id AND l.order_id=o.id AND l.status<>'void' AND l.bill_id IS NULL) pending_lines
    FROM hosp_orders o LEFT JOIN users u ON u.id=o.waiter_user_id WHERE o.company_id=? AND o.status='open' AND o.table_id IS NOT NULL`, req.cid);
  const byTable = new Map(open.map((o) => [o.table_id, o]));
  const tables = all('SELECT * FROM hosp_tables WHERE company_id=? ORDER BY name', req.cid)
    .map((t) => ({ ...t, status: byTable.has(t.id) ? 'occupied' : 'free', order: byTable.get(t.id) || null })); // estado derivado: nunca se guarda
  res.json({ areas: all('SELECT * FROM hosp_areas WHERE company_id=? ORDER BY sort, id', req.cid).map((a) => ({ ...a, tables: tables.filter((t) => t.area_id === a.id) })) });
}));
hospitality.post('/areas', requireAdmin, h((req, res) => {
  const id = insert('hosp_areas', { company_id: req.cid, name: text(req.body?.name, 'El nombre', 80, { required: true }), sort: Number(req.body?.sort) || 0 });
  res.status(201).json(get('SELECT * FROM hosp_areas WHERE id=? AND company_id=?', id, req.cid));
}));
hospitality.put('/areas/:id', requireAdmin, h((req, res) => {
  const a = get('SELECT * FROM hosp_areas WHERE id=? AND company_id=?', idOf(req.params.id, 'Salón'), req.cid);
  if (!a) throw new HttpError(404, 'Salón no encontrado.');
  run('UPDATE hosp_areas SET name=?, active=? WHERE id=? AND company_id=?', req.body?.name != null ? text(req.body.name, 'El nombre', 80, { required: true }) : a.name,
    req.body?.active === false ? 0 : 1, a.id, req.cid);
  res.json(get('SELECT * FROM hosp_areas WHERE id=? AND company_id=?', a.id, req.cid));
}));
hospitality.post('/tables', requireAdmin, h((req, res) => {
  const area = get('SELECT id FROM hosp_areas WHERE id=? AND company_id=?', Number(req.body?.area_id), req.cid);
  if (!area) throw new HttpError(404, 'Salón no encontrado.');
  const id = insert('hosp_tables', { company_id: req.cid, area_id: area.id, name: text(req.body?.name, 'El nombre', 40, { required: true }),
    seats: boundedNumber(req.body?.seats ?? 4, 'Asientos', { min: 1, max: 100 }) });
  res.status(201).json(get('SELECT * FROM hosp_tables WHERE id=? AND company_id=?', id, req.cid));
}));
hospitality.put('/tables/:id', requireAdmin, h((req, res) => {
  const t = get('SELECT * FROM hosp_tables WHERE id=? AND company_id=?', idOf(req.params.id, 'Mesa'), req.cid);
  if (!t) throw new HttpError(404, 'Mesa no encontrada.');
  const active = req.body?.active === false ? 0 : 1;
  if (!active && get("SELECT 1 FROM hosp_orders WHERE company_id=? AND table_id=? AND status='open'", req.cid, t.id)) throw new HttpError(409, 'La mesa tiene una cuenta abierta.');
  run('UPDATE hosp_tables SET name=?, seats=?, active=? WHERE id=? AND company_id=?', req.body?.name != null ? text(req.body.name, 'El nombre', 40, { required: true }) : t.name,
    req.body?.seats != null ? boundedNumber(req.body.seats, 'Asientos', { min: 1, max: 100 }) : t.seats, active, t.id, req.cid);
  res.json(get('SELECT * FROM hosp_tables WHERE id=? AND company_id=?', t.id, req.cid));
}));

// ---------- Órdenes ----------
hospitality.get('/orders', h((req, res) => {
  const status = ['open', 'closed', 'void'].includes(req.query.status) ? req.query.status : 'open';
  res.json(all(`SELECT o.*, t.name table_name, u.name waiter_name,
      (SELECT COUNT(*) FROM hosp_order_lines l WHERE l.company_id=o.company_id AND l.order_id=o.id AND l.status<>'void' AND l.bill_id IS NULL) pending_lines
    FROM hosp_orders o LEFT JOIN hosp_tables t ON t.id=o.table_id LEFT JOIN users u ON u.id=o.waiter_user_id
    WHERE o.company_id=? AND o.status=? ORDER BY o.id DESC LIMIT 500`, req.cid, status));
}));
hospitality.get('/orders/:id', h((req, res) => res.json(withLines(req.cid, loadOrder(req.cid, req.params.id, { open: false })))));

hospitality.post('/orders', h((req, res) => {
  const b = req.body || {};
  const kind = b.kind;
  if (!KINDS[kind]) throw new HttpError(400, 'Tipo de orden no válido.');
  if (!kindEnabled(req.cid, kind)) throw new HttpError(403, 'Módulo no contratado: POS ' + (kind === 'bar' ? 'bar' : 'restaurante') + '. Contacta a soporte para activarlo.');
  const id = tx(() => {
    const shift = get("SELECT id, user_id FROM pos_shifts WHERE id=? AND company_id=? AND status='open'", Number(b.shift_id), req.cid);
    if (!shift) throw new HttpError(400, 'Abre un turno de caja para tomar órdenes.');
    if (req.user.role === 'cashier' && shift.user_id !== req.user.id) throw new HttpError(403, 'El turno pertenece a otro cajero.');
    let tableId = null, tabName = null;
    if (b.table_id) {
      const t = get('SELECT id, active FROM hosp_tables WHERE id=? AND company_id=?', Number(b.table_id), req.cid);
      if (!t || !t.active) throw new HttpError(404, 'Mesa no encontrada.');
      tableId = t.id;
    } else tabName = text(b.tab_name, 'El nombre de la cuenta', 60, { required: true });
    if (b.contact_id && !get('SELECT 1 FROM contacts WHERE id=? AND company_id=?', Number(b.contact_id), req.cid)) throw new HttpError(404, 'Cliente no encontrado.');
    // El índice único parcial impide dos órdenes abiertas en la misma mesa; se traduce a un error claro.
    let orderId;
    try {
      orderId = insert('hosp_orders', { company_id: req.cid, shift_id: shift.id, kind, table_id: tableId, tab_name: tabName, contact_id: b.contact_id ? Number(b.contact_id) : null,
        waiter_user_id: req.user.id, guests: boundedNumber(b.guests ?? 1, 'Comensales', { min: 1, max: 200 }) });
    } catch (e) { if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'La mesa ya tiene una cuenta abierta.'); throw e; }
    log(req, 'hospitality.order_opened', orderId, null, { kind, table_id: tableId, tab_name: tabName });
    return orderId;
  });
  res.status(201).json(withLines(req.cid, loadOrder(req.cid, id)));
}));

hospitality.post('/orders/:id/lines', h((req, res) => {
  const b = req.body || {};
  tx(() => {
    const o = loadOrder(req.cid, req.params.id, { version: b.version });
    const item = get("SELECT * FROM items WHERE id=? AND company_id=? AND active=1 AND has_variants=0", Number(b.item_id), req.cid);
    if (!item) throw new HttpError(404, 'Producto no encontrado.');
    insert('hosp_order_lines', { company_id: req.cid, order_id: o.id, item_id: item.id, description: item.name,
      quantity: boundedNumber(b.quantity ?? 1, 'Cantidad', { min: 0.01, max: 1000 }), note: text(b.note, 'La nota', 200), created_by: req.user.id });
    touch(req.cid, o);
  });
  res.status(201).json(withLines(req.cid, loadOrder(req.cid, req.params.id)));
}));
hospitality.put('/orders/:id/lines/:lid', h((req, res) => {
  tx(() => {
    const o = loadOrder(req.cid, req.params.id, { version: req.body?.version });
    const l = get('SELECT * FROM hosp_order_lines WHERE id=? AND company_id=? AND order_id=?', idOf(req.params.lid, 'Línea'), req.cid, o.id);
    if (!l) throw new HttpError(404, 'Línea no encontrada.');
    if (l.status !== 'pending') throw new HttpError(409, 'La línea ya se envió a cocina; anúlala o agrega otra.');
    run('UPDATE hosp_order_lines SET quantity=?, note=? WHERE id=? AND company_id=?', req.body?.quantity != null ? boundedNumber(req.body.quantity, 'Cantidad', { min: 0.01, max: 1000 }) : l.quantity,
      Object.hasOwn(req.body || {}, 'note') ? text(req.body.note, 'La nota', 200) : l.note, l.id, req.cid);
    touch(req.cid, o);
  });
  res.json(withLines(req.cid, loadOrder(req.cid, req.params.id)));
}));
hospitality.delete('/orders/:id/lines/:lid', h((req, res) => {
  tx(() => {
    const o = loadOrder(req.cid, req.params.id, { version: req.query.version });
    const l = get('SELECT * FROM hosp_order_lines WHERE id=? AND company_id=? AND order_id=?', idOf(req.params.lid, 'Línea'), req.cid, o.id);
    if (!l) throw new HttpError(404, 'Línea no encontrada.');
    if (l.status !== 'pending') throw new HttpError(409, 'La línea ya se envió; usa «Anular» con un motivo.');
    run('DELETE FROM hosp_order_lines WHERE id=? AND company_id=?', l.id, req.cid);
    touch(req.cid, o);
  });
  res.json(withLines(req.cid, loadOrder(req.cid, req.params.id)));
}));

// Enviar comanda: idempotente. Reenviarla no duplica el ticket ni toca el inventario.
hospitality.post('/orders/:id/send', idempotent(), h((req, res) => {
  const ticket = tx(() => {
    const o = loadOrder(req.cid, req.params.id, { version: req.body?.version });
    const pending = all("SELECT * FROM hosp_order_lines WHERE company_id=? AND order_id=? AND status='pending' ORDER BY id", req.cid, o.id);
    if (!pending.length) throw new HttpError(400, 'No hay líneas nuevas para enviar.');
    const ticketId = insert('hosp_tickets', { company_id: req.cid, order_id: o.id, kind: 'new', created_by: req.user.id,
      lines_json: JSON.stringify(pending.map((l) => ({ id: l.id, description: l.description, quantity: l.quantity, note: l.note }))) });
    run(`UPDATE hosp_order_lines SET status='sent', ticket_id=? WHERE company_id=? AND order_id=? AND status='pending'`, ticketId, req.cid, o.id);
    touch(req.cid, o);
    log(req, 'hospitality.order_sent', o.id, null, { ticket_id: ticketId, lines: pending.length });
    return ticketId;
  });
  res.status(201).json({ ticket_id: ticket, order: withLines(req.cid, loadOrder(req.cid, req.params.id)) });
}));

// Anular una línea ya enviada: motivo obligatorio y ticket de anulación para cocina.
// shortcut: sin PIN de supervisor (cualquier usuario con permiso de hostelería); añadirlo si se exige control adicional.
hospitality.post('/orders/:id/lines/:lid/void', h((req, res) => {
  tx(() => {
    const o = loadOrder(req.cid, req.params.id, { version: req.body?.version });
    const l = get('SELECT * FROM hosp_order_lines WHERE id=? AND company_id=? AND order_id=?', idOf(req.params.lid, 'Línea'), req.cid, o.id);
    if (!l) throw new HttpError(404, 'Línea no encontrada.');
    if (l.bill_id) throw new HttpError(409, 'La línea ya está cobrada.');
    if (l.status === 'void') return;
    const reason = text(req.body?.reason, 'El motivo', 200, { required: true });
    run("UPDATE hosp_order_lines SET status='void', void_reason=? WHERE id=? AND company_id=?", reason, l.id, req.cid);
    if (l.status === 'sent') insert('hosp_tickets', { company_id: req.cid, order_id: o.id, kind: 'void', created_by: req.user.id, lines_json: JSON.stringify([{ id: l.id, description: l.description, quantity: l.quantity, note: reason }]) });
    touch(req.cid, o);
    log(req, 'hospitality.line_voided', o.id, { line_id: l.id, status: l.status }, { reason });
  });
  res.json(withLines(req.cid, loadOrder(req.cid, req.params.id)));
}));

hospitality.post('/orders/:id/transfer', h((req, res) => {
  tx(() => {
    const o = loadOrder(req.cid, req.params.id, { version: req.body?.version });
    const t = get('SELECT id, active FROM hosp_tables WHERE id=? AND company_id=?', Number(req.body?.table_id), req.cid);
    if (!t || !t.active) throw new HttpError(404, 'Mesa no encontrada.');
    try { run('UPDATE hosp_orders SET table_id=?, tab_name=NULL WHERE id=? AND company_id=?', t.id, o.id, req.cid); }
    catch (e) { if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'La mesa destino ya tiene una cuenta abierta.'); throw e; }
    touch(req.cid, o);
    log(req, 'hospitality.order_transferred', o.id, { table_id: o.table_id, tab_name: o.tab_name }, { table_id: t.id });
  });
  res.json(withLines(req.cid, loadOrder(req.cid, req.params.id)));
}));

hospitality.post('/orders/:id/void', h((req, res) => {
  tx(() => {
    const o = loadOrder(req.cid, req.params.id, { version: req.body?.version });
    if (get('SELECT 1 FROM hosp_bills WHERE company_id=? AND order_id=?', req.cid, o.id)) throw new HttpError(409, 'La orden tiene partes cobradas; no puede anularse.');
    const reason = text(req.body?.reason, 'El motivo', 200, { required: true });
    run("UPDATE hosp_orders SET status='void', void_reason=?, closed_at=datetime('now') WHERE id=? AND company_id=?", reason, o.id, req.cid);
    touch(req.cid, o);
    log(req, 'hospitality.order_voided', o.id, null, { reason });
  });
  res.json(withLines(req.cid, loadOrder(req.cid, req.params.id, { open: false })));
}));

// Líneas del POS para un conjunto de líneas de la orden. El precio sale siempre del catálogo; nunca del cliente.
function posLinesFor(cid, lines, { waive = false } = {}) {
  const tipTax = legalTipOn(cid) ? get("SELECT id FROM taxes WHERE company_id=? AND type='Propina legal' AND active=1 ORDER BY id LIMIT 1", cid) : null;
  if (legalTipOn(cid) && !tipTax) throw new HttpError(400, 'No existe el impuesto «Propina legal» activo.');
  return { tipTax, lines: lines.map((l) => {
    const item = get('SELECT * FROM items WHERE id=? AND company_id=?', l.item_id, cid);
    const row = itemRow(cid, item);
    const itbis = row.tax_ids.length ? get(`SELECT COALESCE(SUM(percentage),0) r FROM taxes WHERE company_id=? AND type='ITBIS' AND id IN (${row.tax_ids.map(() => '?').join(',')})`, cid, ...row.tax_ids).r : 0;
    const price = row.price_includes_tax && itbis ? round2(row.price / (1 + itbis / 100)) : row.price;
    return { item_id: l.item_id, quantity: l.quantity, price, description: l.note ? `${l.description} (${l.note})` : l.description,
      tax_id: row.tax_ids[0] || null, tax_ids: [...row.tax_ids, ...(tipTax && !waive ? [tipTax.id] : [])] };
  }) };
}
const pickLines = (cid, o, ids) => {
  let lines = all("SELECT * FROM hosp_order_lines WHERE company_id=? AND order_id=? AND status<>'void' AND bill_id IS NULL ORDER BY id", cid, o.id);
  if (Array.isArray(ids) && ids.length) {
    const wanted = new Set(ids.map(Number));
    lines = lines.filter((l) => wanted.has(l.id));
    if (lines.length !== wanted.size) throw new HttpError(400, 'Alguna línea no existe, está anulada o ya se cobró.');
  }
  if (!lines.length) throw new HttpError(400, 'No hay líneas por cobrar.');
  return lines;
};

// Catálogo para tomar pedidos (precios con la misma regla que el cobro).
hospitality.get('/catalog', h((req, res) => res.json({
  categories: all('SELECT id, name FROM item_categories WHERE company_id=? ORDER BY name', req.cid),
  items: all("SELECT id, name, price, category_id, unit FROM items WHERE company_id=? AND active=1 AND has_variants=0 ORDER BY name LIMIT 2000", req.cid),
})));
// Comandas recientes para la pantalla de cocina o barra.
hospitality.get('/tickets', h((req, res) => {
  const kind = ['restaurant', 'bar'].includes(req.query.kind) ? req.query.kind : null;
  res.json(all(`SELECT k.id, k.order_id, k.kind, k.lines_json, k.created_at, o.kind order_kind, o.tab_name, t.name table_name, u.name waiter_name
    FROM hosp_tickets k JOIN hosp_orders o ON o.id=k.order_id AND o.company_id=k.company_id LEFT JOIN hosp_tables t ON t.id=o.table_id LEFT JOIN users u ON u.id=o.waiter_user_id
    WHERE k.company_id=? AND o.status='open' AND (? IS NULL OR o.kind=?) ORDER BY k.id DESC LIMIT 100`, req.cid, kind, kind).map((k) => ({ ...k, lines: JSON.parse(k.lines_json), lines_json: undefined })));
}));
// Totales exactos de lo que se cobraría (misma construcción que el cobro).
hospitality.get('/orders/:id/preview', h((req, res) => {
  const o = loadOrder(req.cid, req.params.id);
  const lines = pickLines(req.cid, o, String(req.query.line_ids || '').split(',').filter(Boolean));
  const { tipTax, lines: pos } = posLinesFor(req.cid, lines, { waive: req.query.no_legal_tip === '1' });
  const calc = computeLines(req.cid, pos);
  res.json({ subtotal: calc.subtotal, itbis: calc.byType.itbis, legal_tip: calc.byType.tip, total: calc.total, legal_tip_on: !!tipTax, line_ids: lines.map((l) => l.id) });
}));

// ---------- Cobro (parcial o total) ----------
// `line_ids` elige qué líneas se cobran (cuenta dividida); sin él se cobra todo lo pendiente.
// Cada parte llama al POS existente: una factura, sus asientos, el inventario (y las recetas) una sola vez.
hospitality.post('/orders/:id/pay', idempotent(), h((req, res) => {
  const b = req.body || {};
  const result = tx(() => {
    const o = loadOrder(req.cid, req.params.id, { version: b.version });
    const lines = pickLines(req.cid, o, b.line_ids);
    const tipOn = legalTipOn(req.cid);
    const waive = b.no_legal_tip === true && tipOn;
    const waiverReason = waive ? text(b.tip_waiver_reason, 'El motivo para quitar la propina legal', 200, { required: true }) : null;
    const { lines: posLines } = posLinesFor(req.cid, lines, { waive });
    const sale = createPosSale(req, { shift_id: o.shift_id, contact_id: b.contact_id || o.contact_id || undefined, payments: b.payments, credit: !!b.credit,
      advance_amount: b.advance_amount, cash_tendered: b.cash_tendered, template_id: b.template_id, lines: posLines, notes: `Mesa/cuenta ${o.table_id ? `#${o.table_id}` : o.tab_name}`,
      auth_token: b.auth_token, override_credit: b.override_credit });
    const billId = insert('hosp_bills', { company_id: req.cid, order_id: o.id, sales_doc_id: sale.invoice_id, legal_tip_waived: waive ? 1 : 0, waiver_reason: waiverReason, created_by: req.user.id });
    run(`UPDATE hosp_order_lines SET bill_id=? WHERE company_id=? AND id IN (${lines.map(() => '?').join(',')})`, billId, req.cid, ...lines.map((l) => l.id));
    const remaining = get("SELECT COUNT(*) n FROM hosp_order_lines WHERE company_id=? AND order_id=? AND status<>'void' AND bill_id IS NULL", req.cid, o.id).n;
    if (!remaining) run("UPDATE hosp_orders SET status='closed', closed_at=datetime('now') WHERE id=? AND company_id=?", o.id, req.cid);
    touch(req.cid, o);
    log(req, 'hospitality.order_paid', o.id, null, { invoice_id: sale.invoice_id, lines: lines.length, closed: !remaining, legal_tip_waived: waive, waiver_reason: waiverReason });
    return { ...sale, bill_id: billId, order_closed: !remaining };
  });
  res.status(201).json(result);
}));
