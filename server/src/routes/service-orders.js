import { atomic, boundedNumber, tenantParent, isoDate } from '../module-validation.js';
import { createSalesDoc } from './sales.js';
import { limitPublicShare } from './delivery.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import { all, defaultWarehouse, get, insert, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { addMovement, h, HttpError, resolveTemplate, round2, takeNumber, today } from '../lib.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';

export const serviceOrders = Router();
export const publicServiceTracking = Router();

function loadServiceOrder(cid, id) {
  const order = get(`
    SELECT o.*,
           c.name contact_name, c.identification contact_identification, c.phone contact_phone, c.email contact_email,
           u.name technician_name,
           uc.name created_by_name,
           d.number invoice_number, d.total invoice_total, d.status invoice_status
    FROM service_orders o
    JOIN contacts c ON c.id = o.contact_id AND c.company_id=o.company_id
    LEFT JOIN users u ON u.id = o.technician_id AND u.company_id=o.company_id
    LEFT JOIN users uc ON uc.id = o.created_by AND uc.company_id=o.company_id
    LEFT JOIN sales_docs d ON d.id = o.invoice_id AND d.company_id=o.company_id
    WHERE o.id = ? AND o.company_id = ?
  `, id, cid);

  if (!order) throw new HttpError(404, 'Orden de servicio no encontrada.');

  order.items = all(`
    SELECT l.*, i.name item_name, i.reference item_reference, i.type item_kind
    FROM service_order_items l
    JOIN service_orders o ON o.id=l.order_id
    LEFT JOIN items i ON i.id = l.item_id AND i.company_id=o.company_id
    WHERE l.order_id = ? AND o.company_id=?
    ORDER BY l.id
  `, id, cid);

  return order;
}

serviceOrders.get('/', h((req, res) => {
  if (req.query.contact_id) tenantParent('contacts', req.query.contact_id, req.cid);
  if (req.query.technician_id) tenantParent('users', req.query.technician_id, req.cid);
  let sql = `
    SELECT o.*,
           c.name contact_name, c.phone contact_phone,
           u.name technician_name,
           d.number invoice_number,
           (SELECT COUNT(*) FROM service_order_items l WHERE l.order_id=o.id) items_count
    FROM service_orders o
    JOIN contacts c ON c.id = o.contact_id AND c.company_id=o.company_id
    LEFT JOIN users u ON u.id = o.technician_id AND u.company_id=o.company_id
    LEFT JOIN sales_docs d ON d.id = o.invoice_id AND d.company_id=o.company_id
    WHERE o.company_id = ?
  `;
  const params = [req.cid];

  if (req.query.status && req.query.status !== 'all') {
    sql += ' AND o.status = ?';
    params.push(req.query.status);
  }
  if (req.query.contact_id) {
    sql += ' AND o.contact_id = ?';
    params.push(req.query.contact_id);
  }
  if (req.query.technician_id) {
    sql += ' AND o.technician_id = ?';
    params.push(req.query.technician_id);
  }
  if (req.query.from) {
    sql += ' AND o.date >= ?';
    params.push(req.query.from);
  }
  if (req.query.to) {
    sql += ' AND o.date <= ?';
    params.push(req.query.to);
  }
  if (req.query.q) {
    const q = `%${String(req.query.q).trim()}%`;
    sql += ' AND (o.number LIKE ? OR o.equipment_type LIKE ? OR o.brand LIKE ? OR o.model LIKE ? OR o.serial_number LIKE ? OR c.name LIKE ?)';
    params.push(q, q, q, q, q, q);
  }

  sql += ' ORDER BY o.date DESC, o.id DESC LIMIT 200';
  const rows = all(sql, ...params);

  const stats = get(`
    SELECT
      COUNT(*) total,
      COUNT(CASE WHEN status='received' THEN 1 END) received,
      COUNT(CASE WHEN status='diagnosing' THEN 1 END) diagnosing,
      COUNT(CASE WHEN status='repairing' THEN 1 END) repairing,
      COUNT(CASE WHEN status='ready' THEN 1 END) ready,
      COUNT(CASE WHEN status='delivered' THEN 1 END) delivered
    FROM service_orders WHERE company_id=?
  `, req.cid);

  res.json({ rows, stats });
}));

serviceOrders.get('/:id', h((req, res) => {
  res.json(loadServiceOrder(req.cid, req.params.id));
}));

const NEXT_STATUS = {
  received: ['diagnosing', 'canceled'], diagnosing: ['budgeted', 'repairing', 'canceled'],
  budgeted: ['repairing', 'canceled'], repairing: ['ready', 'canceled'],
  ready: ['delivered', 'repairing', 'canceled'], delivered: [], canceled: [],
};
function checkTransition(order, status) {
  if (!Object.hasOwn(NEXT_STATUS, status)) throw new HttpError(400, 'Estado inválido.');
  if (order.status !== status && !NEXT_STATUS[order.status]?.includes(status)) throw new HttpError(409, 'Transición de estado no permitida.');
}
function prepareItems(cid, items) {
  if (!Array.isArray(items) || items.length > 200) throw new HttpError(400, 'Agrega como máximo 200 líneas.');
  return items.map((it) => {
    if (!['part', 'labor'].includes(it.type)) throw new HttpError(400, 'Tipo de línea inválido.');
    if (it.item_id) tenantParent('items', it.item_id, cid);
    const quantity = boundedNumber(it.quantity === undefined ? 1 : it.quantity, 'Cantidad', { min: 0.01, max: 1000000 });
    const unit_price = boundedNumber(it.unit_price === undefined ? 0 : it.unit_price, 'Precio');
    const total = boundedNumber(round2(quantity * unit_price), 'Total de línea');
    return { type: it.type, item_id: it.item_id ? Number(it.item_id) : null,
      description: String(it.description || '').trim() || 'Servicio / Pieza', quantity, unit_price, total };
  });
}

serviceOrders.post('/', h(atomic((req, res) => {
  const b = req.body || {};
  const contactId = Number(b.contact_id);
  tenantParent('contacts', contactId, req.cid);
  if (!contactId || !get('SELECT 1 FROM contacts WHERE id=? AND company_id=?', contactId, req.cid)) {
    throw new HttpError(400, 'Selecciona un cliente válido.');
  }

  const equipmentType = String(b.equipment_type || '').trim();
  const faultReported = String(b.fault_reported || '').trim();
  if (!equipmentType || !faultReported) {
    throw new HttpError(400, 'Indica el tipo de equipo y la falla reportada por el cliente.');
  }

  const date = isoDate(b.date || today());
  const dueDate = b.due_date ? isoDate(b.due_date) : null;
  const technicianId = b.technician_id ? Number(b.technician_id) : null;

  if (technicianId) tenantParent('users', technicianId, req.cid);
  if (b.status && b.status !== 'received') throw new HttpError(400, 'La orden nueva debe estar recibida.');

  const publicToken = crypto.randomBytes(16).toString('base64url');

  const orderId = tx(() => {
    let number;
    try {
      const template = resolveTemplate(req.cid, 'service_order');
      number = takeNumber(req.cid, template, date);
    } catch {
      const seq = get("SELECT COALESCE(MAX(CAST(SUBSTR(number,4) AS INTEGER)),0)+1 n FROM service_orders WHERE company_id=?", req.cid).n;
      number = `OS-${String(seq).padStart(6, '0')}`;
    }

    let totalParts = 0;
    let totalLabor = 0;

    const preparedItems = prepareItems(req.cid, b.items ?? []);
    for (const it of preparedItems) {
      if (it.type === 'part') totalParts = round2(totalParts + it.total);
      else totalLabor = round2(totalLabor + it.total);
    }

    const total = boundedNumber(round2(totalParts + totalLabor), 'Total de orden');

    const id = insert('service_orders', {
      company_id: req.cid,
      number,
      contact_id: contactId,
      date,
      due_date: dueDate,
      status: b.status || 'received',
      equipment_type: equipmentType,
      brand: String(b.brand || '').trim() || null,
      model: String(b.model || '').trim() || null,
      serial_number: String(b.serial_number || '').trim() || null,
      color: String(b.color || '').trim() || null,
      accessories: String(b.accessories || '').trim() || null,
      fault_reported: faultReported,
      diagnosis: String(b.diagnosis || '').trim() || null,
      solution: String(b.solution || '').trim() || null,
      technician_id: technicianId,
      notes: String(b.notes || '').trim() || null,
      public_token: publicToken,
      public_token_expires_at: new Date(Date.now() + 90 * 86400000).toISOString(),
      total_parts: totalParts,
      total_labor: totalLabor,
      total,
      created_by: req.user.id,
    });

    for (const line of preparedItems) {
      insert('service_order_items', {
        order_id: id,
        type: line.type,
        item_id: line.item_id,
        description: line.description,
        quantity: line.quantity,
        unit_price: line.unit_price,
        total: line.total,
      });
    }

    auditLog(req.cid, {
      userId: req.user.id,
      action: 'created',
      entity: 'service_order',
      entityId: id,
      after: { number, contact_id: contactId, equipment_type: equipmentType },
    });

    return id;
  });

  res.status(201).json({ ok: true, id: orderId });
})));

serviceOrders.put('/:id', h(atomic((req, res) => {
  const o = get('SELECT * FROM service_orders WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!o) throw new HttpError(404, 'Orden de servicio no encontrada.');

  const b = req.body || {};
  if (o.invoice_id || ['delivered', 'canceled'].includes(o.status)) throw new HttpError(409, 'La orden cerrada no se puede editar.');
  const technicianId = b.technician_id === undefined ? o.technician_id : b.technician_id ? Number(b.technician_id) : null;
  if (technicianId) tenantParent('users', technicianId, req.cid);
  if (b.contact_id) tenantParent('contacts', b.contact_id, req.cid);
  if (b.due_date) isoDate(b.due_date);
  const status = b.status || o.status;
  checkTransition(o, status);

  tx(() => {
    let totalParts = 0;
    let totalLabor = 0;

    if (Array.isArray(b.items)) {
      run('DELETE FROM service_order_items WHERE order_id=?', o.id);
      for (const it of prepareItems(req.cid, b.items)) {
        if (it.type === 'part') totalParts = round2(totalParts + it.total);
        else totalLabor = round2(totalLabor + it.total);
        insert('service_order_items', { order_id: o.id, ...it });
      }
    } else {
      totalParts = o.total_parts;
      totalLabor = o.total_labor;
    }

    const total = boundedNumber(round2(totalParts + totalLabor), 'Total de orden');

    run(`
      UPDATE service_orders SET
        status=?, equipment_type=?, brand=?, model=?, serial_number=?, color=?, accessories=?,
        fault_reported=?, diagnosis=?, solution=?, technician_id=?, notes=?, due_date=?,
        total_parts=?, total_labor=?, total=?,
        delivered_at = CASE WHEN ?='delivered' AND delivered_at IS NULL THEN datetime('now') ELSE delivered_at END
      WHERE id=? AND company_id=?
    `,
      status,
      String(b.equipment_type || o.equipment_type).trim(),
      String(b.brand || o.brand || '').trim() || null,
      String(b.model || o.model || '').trim() || null,
      String(b.serial_number || o.serial_number || '').trim() || null,
      String(b.color || o.color || '').trim() || null,
      String(b.accessories || o.accessories || '').trim() || null,
      String(b.fault_reported || o.fault_reported).trim(),
      String(b.diagnosis || o.diagnosis || '').trim() || null,
      String(b.solution || o.solution || '').trim() || null,
      technicianId,
      String(b.notes || o.notes || '').trim() || null,
      b.due_date || o.due_date,
      totalParts, totalLabor, total,
      status,
      o.id, req.cid
    );

    auditLog(req.cid, {
      userId: req.user.id,
      action: 'updated',
      entity: 'service_order',
      entityId: o.id,
      after: { status, total },
    });
  });

  res.json(loadServiceOrder(req.cid, o.id));
})));

serviceOrders.post('/:id/status', h(atomic((req, res) => {
  const o = get('SELECT * FROM service_orders WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!o) throw new HttpError(404, 'Orden de servicio no encontrada.');

  const status = String(req.body?.status || '');
  checkTransition(o, status);

  run(`
    UPDATE service_orders SET status=?,
      delivered_at = CASE WHEN ?='delivered' AND delivered_at IS NULL THEN datetime('now') ELSE delivered_at END
    WHERE id=? AND company_id=?
  `, status, status, o.id, req.cid);

  auditLog(req.cid, {
    userId: req.user.id,
    action: 'status_changed',
    entity: 'service_order',
    entityId: o.id,
    after: { status },
  });

  res.json({ ok: true, status });
})));

serviceOrders.post('/:id/invoice', h(atomic((req, res) => {
  const o = get('SELECT * FROM service_orders WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!o) throw new HttpError(404, 'Orden de servicio no encontrada.');
  if (o.invoice_id || o.status === 'canceled') throw new HttpError(409, 'La orden ya fue facturada o está cancelada.');
  if (o.status !== 'ready') throw new HttpError(409, 'La orden debe estar lista antes de facturar.');
  const items = all('SELECT * FROM service_order_items WHERE order_id=?', o.id);
  if (!items.length) throw new HttpError(400, 'La orden no tiene repuestos ni servicios cargados.');
  tenantParent('contacts', o.contact_id, req.cid);
  for (const line of items) if (line.item_id) tenantParent('items', line.item_id, req.cid);
  const invoiceId = createSalesDoc(req.cid, req.user.id, 'invoice', {
    contact_id: o.contact_id, date: today(), due_date: today(),
    warehouse_id: defaultWarehouse(req.cid),
    lines: items.map((line) => ({ item_id: line.item_id, description: line.description,
      quantity: line.quantity, price: line.unit_price, discount_pct: 0 })),
    notes: `Orden de servicio ${o.number}`,
  }, { user: req.user, ip: req.ip });
  run("UPDATE service_orders SET invoice_id=?, status='delivered', delivered_at=datetime('now') WHERE id=? AND company_id=?", invoiceId, o.id, req.cid);
  auditLog(req.cid, { userId: req.user.id, action: 'invoiced', entity: 'service_order', entityId: o.id, after: { invoice_id: invoiceId } });
  const inv = get('SELECT number FROM sales_docs WHERE id=? AND company_id=?', invoiceId, req.cid);
  res.json({ ok: true, invoice_id: invoiceId, invoice_number: inv.number });
})));

serviceOrders.post('/:id/tracking', h(atomic((req, res) => {
  const o = get('SELECT id FROM service_orders WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!o) throw new HttpError(404, 'Orden de servicio no encontrada.');
  const token = req.body?.revoke === true ? null : crypto.randomBytes(18).toString('base64url');
  const expiry = token ? new Date(Date.now() + 90 * 86400000).toISOString() : null;
  run('UPDATE service_orders SET public_token=?, public_token_expires_at=? WHERE id=? AND company_id=?', token, expiry, o.id, req.cid);
  auditLog(req.cid, { userId: req.user.id, action: token ? 'tracking_renewed' : 'tracking_revoked', entity: 'service_order', entityId: o.id });
  res.json({ public_token: token, public_token_expires_at: expiry });
})));

// Token de capacidad: sin ids, seriales, notas privadas, personal ni importes.
publicServiceTracking.use((_req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  next();
});
publicServiceTracking.get('/:token', h((req, res) => {
  limitPublicShare(req, res);
  const token = String(req.params.token || '');
  const unavailable = () => new HttpError(404, 'El enlace no es válido o no está disponible.');
  if (!/^[A-Za-z0-9_-]{22,40}$/.test(token)) throw unavailable();
  const o = get(`SELECT o.number, o.equipment_type, o.status, o.date, o.due_date, o.delivered_at,
      COALESCE(c.trade_name, c.name) company_name
    FROM service_orders o JOIN companies c ON c.id=o.company_id
    WHERE o.public_token=? AND julianday(o.public_token_expires_at)>julianday('now') AND o.status<>'canceled'`, token);
  if (!o) throw unavailable();
  res.json(o);
}));
