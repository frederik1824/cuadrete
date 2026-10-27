import crypto from 'node:crypto';
import { Router } from 'express';
import { all, get, insert, run } from '../db.js';
import { post } from '../ledger.js';
import { h, HttpError, hashPassword, recalcSalesDoc, round2, today, verifyPassword } from '../lib.js';
import { requireAdmin } from './auth.js';

/**
 * Controles y funciones adicionales del punto de venta: parámetros por empresa, PIN de supervisor con autorizaciones
 * de un solo propósito, y ventas en espera. El cumplimiento de los límites se exige en el SERVIDOR (no solo en pantalla).
 */
export const posExtra = Router();

const DEFAULTS = { max_discount_pct: 10, allow_price_edit: 0, pin_returns: 0, allow_credit: 0, tip_pct: 0 };
export const posSettings = (cid) => ({ ...DEFAULTS, ...(get('SELECT * FROM pos_settings WHERE company_id=?', cid) || {}) });

// ---------- Autorización de supervisor ----------
const key = () => crypto.createHash('sha256').update(`pos-auth:${process.env.SECRETS_ENCRYPTION_KEY || process.env.MFA_ENCRYPTION_KEY || 'dev-pos-auth'}`).digest();
const sign = (payload) => {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', key()).update(body).digest('base64url')}`;
};
function readToken(token) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', key()).update(body).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
}

/** Exige la autorización de un supervisor para `action` (el administrador no la necesita). Devuelve el supervisor o null. */
export function requireSupervisor(req, action, token) {
  if (req.user.role === 'admin') return null;
  const tokens = Array.isArray(token) ? token : [token];
  for (const raw of tokens) {
    const t = readToken(raw);
    if (t && t.c === req.cid && t.u === req.user.id && t.a === action) return t.s;
  }
  throw new HttpError(403, 'Esta acción requiere la autorización de un supervisor.', 'supervisor_required');
}

const attempts = new Map();
posExtra.post('/authorize', h(async (req, res) => {
  const { pin, action, detail, shift_id } = req.body || {};
  const ACTIONS = ['discount', 'price', 'return', 'void', 'credit'];
  if (!ACTIONS.includes(action)) throw new HttpError(400, 'Acción de autorización inválida.');
  const k = `${req.cid}:${req.user.id}`;
  const rec = attempts.get(k) || { n: 0, until: 0 };
  if (rec.until > Date.now()) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos para volver a intentar.');
  if (!/^\d{4,8}$/.test(String(pin || ''))) throw new HttpError(400, 'Ingresa el PIN del supervisor (4 a 8 dígitos).');
  const supervisors = all(`SELECT p.secret, u.id, u.name FROM pos_pins p JOIN users u ON u.id=p.user_id
    WHERE p.company_id=? AND u.company_id=? AND u.role='admin' AND u.active=1`, req.cid, req.cid);
  let found = null;
  for (const s of supervisors) if (await verifyPassword(String(pin), s.secret)) { found = s; break; }
  if (!found) {
    rec.n += 1; if (rec.n >= 5) { rec.until = Date.now() + 5 * 60 * 1000; rec.n = 0; }
    attempts.set(k, rec);
    throw new HttpError(403, 'PIN incorrecto.');
  }
  attempts.delete(k);
  insert('pos_authorizations', { company_id: req.cid, shift_id: Number(shift_id) || null, user_id: req.user.id, supervisor_id: found.id, action, detail: detail ? String(detail).slice(0, 200) : null });
  res.json({ token: sign({ c: req.cid, u: req.user.id, s: found.id, a: action, exp: Date.now() + 10 * 60 * 1000 }), supervisor: found.name, expires_in: 600 });
}));

// ---------- Parámetros ----------
posExtra.get('/settings', h((req, res) => {
  res.json({ ...posSettings(req.cid), has_pin: !!get('SELECT 1 FROM pos_pins WHERE user_id=?', req.user.id), is_admin: req.user.role === 'admin' });
}));
posExtra.put('/settings', requireAdmin, h((req, res) => {
  const b = req.body || {};
  const cur = posSettings(req.cid);
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const next = {
    max_discount_pct: num(b.max_discount_pct, cur.max_discount_pct, 0, 100),
    allow_price_edit: b.allow_price_edit === undefined ? cur.allow_price_edit : (b.allow_price_edit ? 1 : 0),
    pin_returns: b.pin_returns === undefined ? cur.pin_returns : (b.pin_returns ? 1 : 0),
    allow_credit: b.allow_credit === undefined ? cur.allow_credit : (b.allow_credit ? 1 : 0),
    tip_pct: num(b.tip_pct, cur.tip_pct, 0, 30),
  };
  if (get('SELECT 1 FROM pos_settings WHERE company_id=?', req.cid)) run('UPDATE pos_settings SET max_discount_pct=?, allow_price_edit=?, pin_returns=?, allow_credit=?, tip_pct=?, updated_at=? WHERE company_id=?',
    next.max_discount_pct, next.allow_price_edit, next.pin_returns, next.allow_credit, next.tip_pct, new Date().toISOString(), req.cid);
  else insert('pos_settings', { company_id: req.cid, ...next, updated_at: new Date().toISOString() });
  res.json(posSettings(req.cid));
}));
posExtra.put('/pin', requireAdmin, h(async (req, res) => {
  const pin = String(req.body?.pin || '');
  if (!/^\d{4,8}$/.test(pin)) throw new HttpError(400, 'El PIN debe tener de 4 a 8 dígitos.');
  const secret = await hashPassword(pin);
  if (get('SELECT 1 FROM pos_pins WHERE user_id=?', req.user.id)) run("UPDATE pos_pins SET secret=?, updated_at=datetime('now') WHERE user_id=?", secret, req.user.id);
  else insert('pos_pins', { company_id: req.cid, user_id: req.user.id, secret });
  res.json({ ok: true });
}));

/** Valida descuentos y cambios de precio de una venta: pasan solo con límite, permiso o autorización de supervisor. */
/** Precio de un producto según la lista de precios del cliente (mismo criterio que la pantalla de facturas). */
export function listPriceFor(cid, listId, item) {
  const list = listId && get('SELECT * FROM price_lists WHERE id=? AND company_id=? AND active=1', listId, cid);
  if (!list || list.is_default) return item.price;
  if (list.type === 'percentage') return round2(item.price * (1 - list.percentage / 100));
  return get('SELECT price FROM price_list_items WHERE list_id=? AND item_id=?', list.id, item.id)?.price ?? item.price;
}

// ---------- Promociones automáticas ----------
/** Combina dos descuentos en % (el segundo se aplica sobre lo que deja el primero). Igual en pantalla y servidor. */
export const combinePct = (a, b) => Math.round((100 - ((100 - a) * (100 - b)) / 100) * 10000) / 10000;

export function activePromos(cid, date = today()) {
  return all(`SELECT * FROM pos_promotions WHERE company_id=? AND active=1 AND (starts_on IS NULL OR starts_on<=?) AND (ends_on IS NULL OR ends_on>=?)`, cid, date, date);
}

/** Mejor promoción para una línea (no se acumulan entre sí): % de descuento equivalente sobre la línea. */
export function promoPctFor(promos, item, qty) {
  let best = 0;
  for (const p of promos) {
    if (p.item_id ? p.item_id !== item.id : p.category_id ? p.category_id !== item.category_id : false) continue;
    let pct = 0;
    if (p.kind === 'bogo') {
      if (p.buy_qty > 0 && qty > 0) pct = (Math.floor(qty / p.buy_qty + 1e-9) * (p.buy_qty - p.pay_qty) * 100) / qty;
    } else pct = p.percent;
    if (pct > best) best = pct;
  }
  return Math.min(100, Math.round(best * 10000) / 10000);
}

/** Aplica las promociones vigentes a las líneas de una venta; el servidor es quien decide, no la pantalla. */
export function applyPromotions(cid, lines) {
  const promos = activePromos(cid);
  if (!promos.length) return lines;
  return lines.map((l) => {
    const item = l.item_id && get('SELECT id, category_id FROM items WHERE id=? AND company_id=?', l.item_id, cid);
    const p = item ? promoPctFor(promos, item, Number(l.quantity) || 0) : 0;
    return p > 0 ? { ...l, discount_pct: combinePct(Number(l.discount_pct) || 0, p) } : l;
  });
}

posExtra.get('/promotions', h((req, res) => {
  const rows = req.query.all && req.user.role === 'admin'
    ? all('SELECT * FROM pos_promotions WHERE company_id=? ORDER BY active DESC, id DESC', req.cid)
    : activePromos(req.cid);
  res.json(rows);
}));
const PROMO_KINDS = ['percent', 'bogo'];
function promoBody(req) {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) throw new HttpError(400, 'Escribe un nombre para la promoción.');
  if (!PROMO_KINDS.includes(b.kind)) throw new HttpError(400, 'Tipo de promoción inválido.');
  const out = { name, kind: b.kind, percent: 0, buy_qty: 0, pay_qty: 0, item_id: null, category_id: null, starts_on: b.starts_on || null, ends_on: b.ends_on || null, active: b.active === 0 || b.active === false ? 0 : 1 };
  if (b.kind === 'percent') {
    out.percent = Number(b.percent);
    if (!(out.percent > 0 && out.percent <= 100)) throw new HttpError(400, 'El porcentaje debe estar entre 0 y 100.');
  } else {
    out.buy_qty = Number(b.buy_qty); out.pay_qty = Number(b.pay_qty);
    if (!(out.buy_qty >= 2 && out.pay_qty >= 0 && out.pay_qty < out.buy_qty)) throw new HttpError(400, 'Indica cuántos lleva el cliente y cuántos paga (menos que los que lleva).');
  }
  if (b.item_id) {
    if (!get('SELECT 1 FROM items WHERE id=? AND company_id=?', b.item_id, req.cid)) throw new HttpError(400, 'Producto inválido.');
    out.item_id = Number(b.item_id);
  } else if (b.category_id) {
    if (!get('SELECT 1 FROM item_categories WHERE id=? AND company_id=?', b.category_id, req.cid)) throw new HttpError(400, 'Categoría inválida.');
    out.category_id = Number(b.category_id);
  }
  if (out.starts_on && out.ends_on && out.ends_on < out.starts_on) throw new HttpError(400, 'La fecha final es anterior a la inicial.');
  return out;
}
posExtra.post('/promotions', requireAdmin, h((req, res) => {
  const id = insert('pos_promotions', { company_id: req.cid, ...promoBody(req) });
  res.status(201).json(get('SELECT * FROM pos_promotions WHERE id=?', id));
}));
posExtra.put('/promotions/:id', requireAdmin, h((req, res) => {
  if (!get('SELECT 1 FROM pos_promotions WHERE id=? AND company_id=?', req.params.id, req.cid)) throw new HttpError(404, 'Promoción no encontrada.');
  const d = promoBody(req);
  run(`UPDATE pos_promotions SET name=?, kind=?, percent=?, buy_qty=?, pay_qty=?, item_id=?, category_id=?, starts_on=?, ends_on=?, active=? WHERE id=? AND company_id=?`,
    d.name, d.kind, d.percent, d.buy_qty, d.pay_qty, d.item_id, d.category_id, d.starts_on, d.ends_on, d.active, req.params.id, req.cid);
  res.json(get('SELECT * FROM pos_promotions WHERE id=?', req.params.id));
}));
posExtra.delete('/promotions/:id', requireAdmin, h((req, res) => {
  run('DELETE FROM pos_promotions WHERE id=? AND company_id=?', req.params.id, req.cid);
  res.json({ ok: true });
}));

/** Precios de la lista del cliente para el POS: solo los que difieren del precio general. */
posExtra.get('/price-lists/:id', h((req, res) => {
  const list = get('SELECT * FROM price_lists WHERE id=? AND company_id=? AND active=1', req.params.id, req.cid);
  if (!list) throw new HttpError(404, 'Lista de precios no encontrada.');
  const prices = {};
  for (const i of all('SELECT id, price FROM items WHERE company_id=? AND active=1 AND has_variants=0', req.cid)) {
    const p = listPriceFor(req.cid, list.id, i);
    if (Math.abs(p - i.price) > 0.004) prices[i.id] = p;
  }
  res.json({ id: list.id, name: list.name, prices });
}));

export function enforceSaleControls(req, lines, token, contact) {
  if (req.user.role === 'admin') return;
  const cfg = posSettings(req.cid);
  let needDiscount = false; let needPrice = false;
  for (const l of lines) {
    if (Number(l.discount_pct) > cfg.max_discount_pct + 0.001) needDiscount = true;
    if (l.item_id) {
      const it = get('SELECT id, price FROM items WHERE id=? AND company_id=?', l.item_id, req.cid);
      if (it && Math.abs(Number(l.price) - it.price) > 0.005 && Math.abs(Number(l.price) - listPriceFor(req.cid, contact?.price_list_id, it)) > 0.005) {
        const tier = get('SELECT price FROM item_price_tiers WHERE item_id=? AND company_id=? AND min_quantity<=? AND (max_quantity IS NULL OR max_quantity>=?) ORDER BY min_quantity DESC LIMIT 1', l.item_id, req.cid, Number(l.quantity) || 1, Number(l.quantity) || 1);
        if (!tier || Math.abs(Number(l.price) - tier.price) > 0.005) {
          needPrice = true;
        }
      }
    }
  }
  if (needPrice && !cfg.allow_price_edit) requireSupervisor(req, 'price', token);
  if (needDiscount) requireSupervisor(req, 'discount', token);
}

// ---------- Ventas en espera ----------
posExtra.get('/held', h((req, res) => {
  const reg = Number(req.query.register_id);
  if (!reg || !get('SELECT 1 FROM pos_registers WHERE id=? AND company_id=?', reg, req.cid)) throw new HttpError(400, 'Caja inválida.');
  const rows = all(`SELECT h.id, h.label, h.created_at, h.payload, u.name user_name FROM pos_held_sales h JOIN users u ON u.id=h.user_id
    WHERE h.company_id=? AND h.register_id=? ORDER BY h.id`, req.cid, reg);
  res.json(rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) })));
}));
posExtra.post('/held', h((req, res) => {
  const b = req.body || {};
  const reg = Number(b.register_id);
  if (!reg || !get('SELECT 1 FROM pos_registers WHERE id=? AND company_id=?', reg, req.cid)) throw new HttpError(400, 'Caja inválida.');
  const payload = b.payload;
  if (!payload || !Array.isArray(payload.lines) || !payload.lines.length) throw new HttpError(400, 'No hay productos para poner en espera.');
  const text = JSON.stringify(payload);
  if (text.length > 60000) throw new HttpError(400, 'La venta es demasiado grande para ponerla en espera.');
  if (get('SELECT COUNT(*) n FROM pos_held_sales WHERE company_id=? AND register_id=?', req.cid, reg).n >= 20) throw new HttpError(400, 'Hay demasiadas ventas en espera en esta caja (máximo 20).');
  const id = insert('pos_held_sales', { company_id: req.cid, register_id: reg, user_id: req.user.id, label: String(b.label || '').slice(0, 60) || null, payload: text });
  res.status(201).json({ id });
}));
posExtra.delete('/held/:id', h((req, res) => {
  const row = get('SELECT id FROM pos_held_sales WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!row) throw new HttpError(404, 'Venta en espera no encontrada.');
  run('DELETE FROM pos_held_sales WHERE id=?', row.id);
  res.json({ ok: true });
}));

// ---------- Crédito del cliente (límite y anticipos / crédito a favor) ----------
function customerAdvances(cid, contactId) {
  return all(`SELECT p.id, p.number, p.amount, p.date, p.amount - COALESCE((SELECT SUM(a.amount) FROM advance_applications a WHERE a.payment_id=p.id),0) remaining
    FROM payments p WHERE p.company_id=? AND p.contact_id=? AND p.direction='in' AND p.kind='advance' AND p.status<>'void' ORDER BY p.date, p.id`, cid, contactId)
    .map((a) => ({ ...a, remaining: round2(a.remaining) })).filter((a) => a.remaining > 0.004);
}

posExtra.get('/customers/:id/credit', h((req, res) => {
  const c = get("SELECT id, name, credit_limit, payment_term_days FROM contacts WHERE id=? AND company_id=?", req.params.id, req.cid);
  if (!c) throw new HttpError(404, 'Cliente no encontrado.');
  const owed = round2(get(`SELECT COALESCE(SUM(total-paid),0) v FROM sales_docs WHERE company_id=? AND contact_id=? AND doc_type IN ('invoice','sales_debit_note') AND status='open'`, req.cid, c.id).v);
  const advances = customerAdvances(req.cid, c.id);
  res.json({
    contact: c, allow_credit: !!posSettings(req.cid).allow_credit, owed, credit_limit: c.credit_limit || 0,
    available_limit: c.credit_limit > 0 ? round2(Math.max(0, c.credit_limit - owed)) : null,
    advances, advance_total: round2(advances.reduce((s, a) => s + a.remaining, 0)),
  });
}));

/** Aplica crédito a favor (anticipos) del cliente a una factura, de los más antiguos a los más nuevos. */
export function applyCustomerAdvances(cid, userId, contactId, docId, amount) {
  let left = round2(amount);
  const available = customerAdvances(cid, contactId);
  if (round2(available.reduce((s, a) => s + a.remaining, 0)) + 0.005 < left) throw new HttpError(400, 'El cliente no tiene tanto crédito a favor disponible.');
  for (const a of available) {
    if (left <= 0.004) break;
    const use = round2(Math.min(left, a.remaining));
    const appId = insert('advance_applications', { company_id: cid, payment_id: a.id, sales_doc_id: docId, amount: use, date: today(), created_by: userId });
    left = round2(left - use);
    post(cid, 'advance_application', appId);
  }
  recalcSalesDoc(docId);
}
