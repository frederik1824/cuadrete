import { atomic, boundedNumber, tenantParent } from '../module-validation.js';
import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { h, HttpError, round2, today } from '../lib.js';

export const loyalty = Router();

export function getLoyaltySettings(cid) {
  return get('SELECT * FROM loyalty_settings WHERE company_id=?', cid) || {
    enabled: 0, points_per_amount: 100, point_value: 1, min_redeem_points: 10,
  };
}

loyalty.get('/settings', h((req, res) => {
  res.json(getLoyaltySettings(req.cid));
}));

loyalty.put('/settings', h(atomic((req, res) => {
  const { enabled, points_per_amount, point_value, min_redeem_points } = req.body || {};
  const isEnabled = enabled === 1 || enabled === true ? 1 : 0;
  const ppa = boundedNumber(points_per_amount, 'Monto por punto', { min: 0.01 });
  const pv = boundedNumber(point_value, 'Valor por punto', { min: 0.01, max: 1000000 });
  const mrp = boundedNumber(min_redeem_points, 'Mínimo para canjear');

  run(`
    INSERT INTO loyalty_settings (company_id, enabled, points_per_amount, point_value, min_redeem_points, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(company_id) DO UPDATE SET
      enabled=excluded.enabled,
      points_per_amount=excluded.points_per_amount,
      point_value=excluded.point_value,
      min_redeem_points=excluded.min_redeem_points,
      updated_at=datetime('now')
  `, req.cid, isEnabled, ppa, pv, mrp);

  auditLog(req.cid, { userId: req.user.id, action: 'updated', entity: 'loyalty_settings', after: { enabled: isEnabled, points_per_amount: ppa, point_value: pv, min_redeem_points: mrp } });
  res.json({ ok: true, settings: getLoyaltySettings(req.cid) });
})));

loyalty.get('/contacts/:contactId', h((req, res) => {
  const contact = get('SELECT id, name, identification, loyalty_points FROM contacts WHERE id=? AND company_id=?', req.params.contactId, req.cid);
  if (!contact) throw new HttpError(404, 'Cliente no encontrado.');

  const settings = getLoyaltySettings(req.cid);
  const transactions = all(`
    SELECT t.*, d.number doc_number, p.number payment_number
    FROM loyalty_transactions t
    LEFT JOIN sales_docs d ON d.id = t.doc_id AND d.company_id=t.company_id
    LEFT JOIN payments p ON p.id = t.payment_id AND p.company_id=t.company_id
    WHERE t.company_id = ? AND t.contact_id = ?
    ORDER BY t.date DESC, t.id DESC LIMIT 50
  `, req.cid, contact.id);

  const points = round2(Number(contact.loyalty_points) || 0);
  const cashEquivalent = round2(points * Number(settings.point_value || 1.0));

  res.json({
    contact_id: contact.id,
    contact_name: contact.name,
    loyalty_points: points,
    cash_equivalent: cashEquivalent,
    point_value: settings.point_value,
    min_redeem_points: settings.min_redeem_points,
    transactions,
  });
}));

loyalty.get('/ranking', h((req, res) => {
  const rows = all(`
    SELECT c.id, c.name, c.identification, c.phone, c.email,
           ROUND(COALESCE(c.loyalty_points, 0), 2) points,
           ROUND(COALESCE(SUM(CASE WHEN t.type='earned' THEN t.points ELSE 0 END), 0), 2) total_earned,
           ROUND(COALESCE(SUM(CASE WHEN t.type='redeemed' THEN ABS(t.points) ELSE 0 END), 0), 2) total_redeemed,
           COUNT(t.id) operations_count
    FROM contacts c
    LEFT JOIN loyalty_transactions t ON t.contact_id = c.id AND t.company_id = c.company_id
    WHERE c.company_id = ? AND c.active = 1
    GROUP BY c.id
    ORDER BY points DESC, c.name ASC LIMIT 50
  `, req.cid);

  const stats = get(`
    SELECT
      ROUND(COALESCE(SUM(c.loyalty_points), 0), 2) active_points,
      COUNT(DISTINCT CASE WHEN c.loyalty_points > 0 THEN c.id END) active_customers,
      ROUND(COALESCE((SELECT SUM(points) FROM loyalty_transactions WHERE company_id=? AND type='earned'), 0), 2) total_issued,
      ROUND(COALESCE((SELECT SUM(ABS(points)) FROM loyalty_transactions WHERE company_id=? AND type='redeemed'), 0), 2) total_redeemed
    FROM contacts c WHERE c.company_id = ?
  `, req.cid, req.cid, req.cid);

  const settings = getLoyaltySettings(req.cid);

  res.json({
    ranking: rows,
    stats: {
      ...stats,
      active_cash_liability: round2(Number(stats.active_points || 0) * Number(settings.point_value || 1.0))
    },
    settings,
  });
}));

loyalty.post('/adjust', h(atomic((req, res) => {
  const { contact_id, points, notes } = req.body || {};
  const cid = Number(contact_id);
  const pts = boundedNumber(points, 'Puntos', { min: -1000000000 });
  if (!cid || !pts) throw new HttpError(400, 'Indica el cliente y la cantidad de puntos a ajustar.');

  const contact = get('SELECT * FROM contacts WHERE id=? AND company_id=?', cid, req.cid);
  if (!contact) throw new HttpError(404, 'Cliente no encontrado.');

  const currentPoints = round2(Number(contact.loyalty_points) || 0);
  const newPoints = round2(currentPoints + pts);
  if (newPoints < 0) throw new HttpError(400, `El cliente solo dispone de ${currentPoints} puntos.`);

  tx(() => {
    run('UPDATE contacts SET loyalty_points=? WHERE id=? AND company_id=?', newPoints, cid, req.cid);
    insert('loyalty_transactions', {
      company_id: req.cid,
      contact_id: cid,
      type: 'adjusted',
      points: pts,
      amount_equivalent: 0,
      notes: notes || 'Ajuste manual de balance de puntos',
      date: today(),
    });

    auditLog(req.cid, {
      userId: req.user.id,
      action: 'loyalty_adjusted',
      entity: 'contact',
      entityId: cid,
      after: { previous: currentPoints, adjustment: pts, new_balance: newPoints },
    });
  });

  res.json({ ok: true, loyalty_points: newPoints });
})));

loyalty.post('/redeem', h(atomic((req, res) => {
  const { contact_id, points, doc_id, notes } = req.body || {};
  const cid = Number(contact_id);
  const pts = boundedNumber(points, 'Puntos', { min: 0.01 });
  if (!cid || pts <= 0) throw new HttpError(400, 'Indica una cantidad de puntos válida a canjear.');

  const contact = get('SELECT * FROM contacts WHERE id=? AND company_id=?', cid, req.cid);
  if (!contact) throw new HttpError(404, 'Cliente no encontrado.');

  const settings = getLoyaltySettings(req.cid);
  if (!settings.enabled) throw new HttpError(400, 'El programa de fidelización no está habilitado actualmente.');

  if (pts < Number(settings.min_redeem_points || 0)) {
    throw new HttpError(400, `El mínimo requerido para canjear es de ${settings.min_redeem_points} puntos.`);
  }

  const currentPoints = round2(Number(contact.loyalty_points) || 0);
  if (currentPoints < pts) {
    throw new HttpError(400, `Puntos insuficientes. El cliente solo tiene ${currentPoints} puntos disponibles.`);
  }

  if (doc_id) {
    const doc = tenantParent('sales_docs', doc_id, req.cid);
    if (doc.contact_id !== cid || doc.doc_type !== 'invoice' || ['draft', 'void'].includes(doc.status)) throw new HttpError(404, 'Factura no encontrada.');
  }
  const amountEquivalent = boundedNumber(round2(pts * settings.point_value), 'Valor del canje');
  const newPoints = round2(currentPoints - pts);

  tx(() => {
    run('UPDATE contacts SET loyalty_points=? WHERE id=? AND company_id=?', newPoints, cid, req.cid);
    insert('loyalty_transactions', {
      company_id: req.cid,
      contact_id: cid,
      type: 'redeemed',
      points: -pts,
      amount_equivalent: amountEquivalent,
      doc_id: doc_id ? Number(doc_id) : null,
      notes: notes || `Canje de ${pts} puntos por valor de RD$ ${amountEquivalent}`,
      date: today(),
    });
  });

  auditLog(req.cid, { userId: req.user.id, action: 'loyalty_redeemed', entity: 'contact', entityId: cid, after: { points: pts, remaining_points: newPoints, doc_id: doc_id || null } });
  res.json({ ok: true, redeemed_points: pts, amount_equivalent: amountEquivalent, remaining_points: newPoints });
})));
