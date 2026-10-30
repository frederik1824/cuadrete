import { atomic, boundedNumber, tenantParent, isoDate } from '../module-validation.js';
import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { h, HttpError, round2, today } from '../lib.js';

export const promotions = Router();

const PROMO_KINDS = ['percent', 'fixed_discount', 'fixed_price', 'bogo'];

export function validatePromo(req) {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) throw new HttpError(400, 'El nombre de la promoción u oferta es obligatorio.');

  const kind = b.kind || 'percent';
  if (!PROMO_KINDS.includes(kind)) {
    throw new HttpError(400, 'Tipo de promoción inválido. Opciones: porcentaje, descuento fijo, precio especial o lleva X paga Y.');
  }

  let percent = 0;
  let fixedDiscount = 0;
  let fixedPrice = 0;
  let buyQty = 0;
  let payQty = 0;

  if (kind === 'percent') {
    percent = boundedNumber(b.percent, 'percent', { min: 0.01, max: 100 });
    if (percent <= 0 || percent > 100) throw new HttpError(400, 'El porcentaje de descuento debe estar entre 1% y 100%.');
  } else if (kind === 'fixed_discount') {
    fixedDiscount = boundedNumber(b.fixed_discount, 'fixed_discount', { min: 0.01, max: 1000000000 });
    if (fixedDiscount <= 0) throw new HttpError(400, 'El monto de descuento debe ser mayor a 0.');
  } else if (kind === 'fixed_price') {
    fixedPrice = boundedNumber(b.fixed_price, 'fixed_price', { min: 0.01, max: 1000000000 });
    if (fixedPrice <= 0) throw new HttpError(400, 'El precio especial de oferta debe ser mayor a 0.');
  } else if (kind === 'bogo') {
    buyQty = boundedNumber(b.buy_qty, 'Cantidad', { min: 1, max: 1000000, integer: true });
    payQty = boundedNumber(b.pay_qty, 'Cantidad', { min: 1, max: 1000000, integer: true });
    if (buyQty < 2 || payQty < 1 || payQty >= buyQty) {
      throw new HttpError(400, 'Para promociones por volumen (BOGO), la cantidad que lleva debe ser mayor a la que paga (ej. Lleva 2 Paga 1).');
    }
  }

  let itemId = null;
  let categoryId = null;

  if (b.item_id) tenantParent('items', b.item_id, req.cid);
  if (b.category_id) tenantParent('item_categories', b.category_id, req.cid);
  if (b.item_id) {
    const item = get('SELECT id FROM items WHERE id=? AND company_id=?', b.item_id, req.cid);
    if (!item) throw new HttpError(400, 'Producto seleccionado no encontrado.');
    itemId = item.id;
  } else if (b.category_id) {
    const cat = get('SELECT id FROM item_categories WHERE id=? AND company_id=?', b.category_id, req.cid);
    if (!cat) throw new HttpError(400, 'Categoría seleccionada no encontrada.');
    categoryId = cat.id;
  }

  const startsOn = b.starts_on ? isoDate(b.starts_on) : null;
  const endsOn = b.ends_on ? isoDate(b.ends_on) : null;

  if (startsOn && endsOn && endsOn < startsOn) {
    throw new HttpError(400, 'La fecha de fin no puede ser anterior a la fecha de inicio.');
  }

  return {
    name,
    description: String(b.description || '').trim() || null,
    kind,
    percent,
    fixed_discount: fixedDiscount,
    fixed_price: fixedPrice,
    buy_qty: buyQty,
    pay_qty: payQty,
    min_order_amount: boundedNumber(b.min_order_amount ?? 0, 'Compra mínima'),
    item_id: itemId,
    category_id: categoryId,
    starts_on: startsOn,
    ends_on: endsOn,
    active: b.active === 0 || b.active === false ? 0 : 1,
  };
}

promotions.get('/', h((req, res) => {
  const t = today();
  let sql = `
    SELECT p.*,
           i.name item_name, i.reference item_reference, i.price item_price,
           c.name category_name
    FROM pos_promotions p
    LEFT JOIN items i ON i.id = p.item_id AND i.company_id=p.company_id
    LEFT JOIN item_categories c ON c.id = p.category_id AND c.company_id=p.company_id
    WHERE p.company_id = ?
  `;
  const params = [req.cid];

  if (req.query.status === 'active') {
    sql += ` AND p.active = 1 AND (p.starts_on IS NULL OR p.starts_on <= ?) AND (p.ends_on IS NULL OR p.ends_on >= ?)`;
    params.push(t, t);
  } else if (req.query.status === 'upcoming') {
    sql += ` AND p.active = 1 AND p.starts_on > ?`;
    params.push(t);
  } else if (req.query.status === 'expired') {
    sql += ` AND p.ends_on < ?`;
    params.push(t);
  }

  if (req.query.q) {
    const q = `%${String(req.query.q).trim()}%`;
    sql += ` AND (p.name LIKE ? OR p.description LIKE ? OR i.name LIKE ? OR c.name LIKE ?)`;
    params.push(q, q, q, q);
  }

  sql += ' ORDER BY p.active DESC, p.starts_on DESC, p.id DESC';
  const rows = all(sql, ...params);

  // Compute status flag for UI
  const computed = rows.map((r) => {
    let state = 'active';
    if (!r.active) {
      state = 'disabled';
    } else if (r.starts_on && r.starts_on > t) {
      state = 'upcoming';
    } else if (r.ends_on && r.ends_on < t) {
      state = 'expired';
    }
    return { ...r, state };
  });

  const stats = {
    total: computed.length,
    active: computed.filter((c) => c.state === 'active').length,
    upcoming: computed.filter((c) => c.state === 'upcoming').length,
    expired: computed.filter((c) => c.state === 'expired').length,
  };

  res.json({ rows: computed, stats });
}));

promotions.get('/active-list', h((req, res) => {
  const t = today();
  const rows = all(`
    SELECT p.*, i.name item_name, i.reference item_reference, i.price item_price, c.name category_name
    FROM pos_promotions p
    LEFT JOIN items i ON i.id = p.item_id AND i.company_id=p.company_id
    LEFT JOIN item_categories c ON c.id = p.category_id AND c.company_id=p.company_id
    WHERE p.company_id = ? AND p.active = 1
      AND (p.starts_on IS NULL OR p.starts_on <= ?)
      AND (p.ends_on IS NULL OR p.ends_on >= ?)
    ORDER BY p.id DESC
  `, req.cid, t, t);
  res.json(rows);
}));

promotions.get('/:id', h((req, res) => {
  const row = get(`
    SELECT p.*, i.name item_name, i.reference item_reference, c.name category_name
    FROM pos_promotions p
    LEFT JOIN items i ON i.id = p.item_id AND i.company_id=p.company_id
    LEFT JOIN item_categories c ON c.id = p.category_id AND c.company_id=p.company_id
    WHERE p.id = ? AND p.company_id = ?
  `, req.params.id, req.cid);
  if (!row) throw new HttpError(404, 'Promoción u oferta no encontrada.');
  res.json(row);
}));

promotions.post('/', h(atomic((req, res) => {
  const data = validatePromo(req);
  const id = insert('pos_promotions', { company_id: req.cid, ...data });

  auditLog(req.cid, {
    userId: req.user.id,
    action: 'created',
    entity: 'promotion',
    entityId: id,
    after: data,
  });

  const created = get('SELECT * FROM pos_promotions WHERE id=? AND company_id=?', id, req.cid);
  res.status(201).json(created);
})));

promotions.put('/:id', h(atomic((req, res) => {
  const existing = get('SELECT id FROM pos_promotions WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!existing) throw new HttpError(404, 'Promoción no encontrada.');

  const data = validatePromo(req);
  run(`
    UPDATE pos_promotions SET
      name=?, description=?, kind=?, percent=?, fixed_discount=?, fixed_price=?,
      buy_qty=?, pay_qty=?, min_order_amount=?, item_id=?, category_id=?,
      starts_on=?, ends_on=?, active=?
    WHERE id=? AND company_id=?
  `,
    data.name, data.description, data.kind, data.percent, data.fixed_discount, data.fixed_price,
    data.buy_qty, data.pay_qty, data.min_order_amount, data.item_id, data.category_id,
    data.starts_on, data.ends_on, data.active,
    req.params.id, req.cid
  );

  auditLog(req.cid, {
    userId: req.user.id,
    action: 'updated',
    entity: 'promotion',
    entityId: req.params.id,
    after: data,
  });

  const updated = get('SELECT * FROM pos_promotions WHERE id=? AND company_id=?', req.params.id, req.cid);
  res.json(updated);
})));

promotions.post('/:id/toggle', h(atomic((req, res) => {
  const existing = get('SELECT id, active FROM pos_promotions WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!existing) throw new HttpError(404, 'Promoción no encontrada.');

  const nextActive = existing.active ? 0 : 1;
  run('UPDATE pos_promotions SET active=? WHERE id=? AND company_id=?', nextActive, existing.id, req.cid);

  auditLog(req.cid, {
    userId: req.user.id,
    action: 'toggle_active',
    entity: 'promotion',
    entityId: existing.id,
    after: { active: nextActive },
  });

  res.json({ ok: true, active: nextActive });
})));

promotions.delete('/:id', h(atomic((req, res) => {
  const existing = get('SELECT id FROM pos_promotions WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!existing) throw new HttpError(404, 'Promoción no encontrada.');

  run('DELETE FROM pos_promotions WHERE id=? AND company_id=?', req.params.id, req.cid);

  auditLog(req.cid, {
    userId: req.user.id,
    action: 'deleted',
    entity: 'promotion',
    entityId: req.params.id,
  });

  res.json({ ok: true });
})));
