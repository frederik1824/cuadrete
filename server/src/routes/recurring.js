import { Router } from 'express';
import { all, get, insert, run, tx, update } from '../db.js';
import { h, HttpError, computeLines, today, addDays } from '../lib.js';
import { createSalesDoc } from './sales.js';
import { createPayment } from './money.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';

export const recurring = Router();

const UNITS = { day: 'día(s)', week: 'semana(s)', month: 'mes(es)', year: 'año(s)' };

export function advance(date, unit, every) {
  const d = new Date(date + 'T00:00:00Z');
  const n = Math.max(1, Number(every) || 1);
  if (unit === 'day') d.setUTCDate(d.getUTCDate() + n);
  else if (unit === 'week') d.setUTCDate(d.getUTCDate() + 7 * n);
  else if (unit === 'year') d.setUTCFullYear(d.getUTCFullYear() + n);
  else {
    // Mes: conserva el día (o el último día del mes si no existe)
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return d.toISOString().slice(0, 10);
}

function load(cid, id) {
  const r = get(
    `SELECT r.*, c.name contact_name, b.name account_name FROM recurring_docs r LEFT JOIN contacts c ON c.id=r.contact_id
     LEFT JOIN bank_accounts b ON b.id=r.account_id WHERE r.id=? AND r.company_id=?`, id, cid);
  if (!r) throw new HttpError(404, 'Registro recurrente no encontrado.');
  r.data = JSON.parse(r.data || '{}');
  r.history = r.kind === 'invoice'
    ? all(`SELECT id, number, date, total, status FROM sales_docs WHERE recurring_id=? ORDER BY date DESC, id DESC LIMIT 50`, r.id)
    : all(`SELECT id, number, date, amount total, status FROM payments WHERE recurring_id=? ORDER BY date DESC, id DESC LIMIT 50`, r.id);
  r.frequency_label = `Cada ${r.frequency_every} ${UNITS[r.frequency_unit]}`;
  return r;
}

function validate(cid, b) {
  if (!['invoice', 'payment_out'].includes(b.kind)) throw new HttpError(400, 'Tipo de recurrencia inválido.');
  if (!UNITS[b.frequency_unit]) throw new HttpError(400, 'Frecuencia inválida.');
  if (!b.start_date) throw new HttpError(400, 'Indica la fecha de inicio.');
  if (b.end_date && b.end_date < b.start_date) throw new HttpError(400, 'La vigencia debe ser posterior a la fecha de inicio.');
  const lines = b.data?.lines || [];
  if (b.kind === 'invoice') {
    if (!get('SELECT 1 FROM contacts WHERE id=? AND company_id=?', b.contact_id, cid)) throw new HttpError(400, 'Selecciona el cliente.');
    computeLines(cid, lines); // valida ítems e impuestos
  } else {
    if (!get('SELECT 1 FROM bank_accounts WHERE id=? AND company_id=?', b.account_id, cid)) throw new HttpError(400, 'Selecciona la cuenta bancaria.');
    if (!lines.some((l) => l.category_id && Number(l.amount) > 0)) throw new HttpError(400, 'Agrega al menos una categoría con monto.');
  }
  return {
    kind: b.kind, name: b.name || null, contact_id: b.contact_id || null, template_id: b.template_id || null, account_id: b.account_id || null,
    frequency_unit: b.frequency_unit, frequency_every: Math.max(1, Number(b.frequency_every) || 1), start_date: b.start_date,
    end_date: b.end_date || null, payment_term_days: Number(b.payment_term_days) || 0, generate_as: b.generate_as === 'draft' ? 'draft' : 'open',
    data: JSON.stringify(b.data || {}), active: b.active === 0 ? 0 : 1,
  };
}

/** Genera el documento de una recurrencia para una fecha. */
function generate(r, date) {
  const data = typeof r.data === 'string' ? JSON.parse(r.data || '{}') : r.data;
  if (r.kind === 'invoice') {
    return createSalesDoc(r.company_id, r.created_by, 'invoice', {
      ...data, contact_id: r.contact_id, template_id: r.template_id, date, due_date: addDays(date, r.payment_term_days),
      draft: r.generate_as === 'draft', recurring_id: r.id,
    });
  }
  return createPayment(r.company_id, r.created_by, 'out', {
    account_id: r.account_id, contact_id: r.contact_id, date, method: data.method || 'transfer', notes: data.notes, recurring_id: r.id,
    cost_center_id: data.cost_center_id,
    allocations: (data.lines || []).map((l) => ({ category_id: l.category_id, amount: Number(l.amount), description: l.description })),
  });
}

/** Procesa todas las recurrencias vencidas (se ejecuta al iniciar y cada hora). */
export function runDue(companyId) {
  const t = today();
  const rows = all(
    `SELECT * FROM recurring_docs WHERE active=1 AND next_date <= ? ${companyId ? 'AND company_id=?' : ''}`, ...(companyId ? [t, companyId] : [t]));
  let created = 0;
  for (const r of rows) {
    let next = r.next_date;
    try {
      for (let i = 0; i < 24 && next <= t && (!r.end_date || next <= r.end_date); i++) {
        const generatedNext = advance(next, r.frequency_unit, r.frequency_every);
        tx(() => {
          generate(r, next);
          run('UPDATE recurring_docs SET next_date=?, last_error=NULL WHERE id=?', generatedNext, r.id);
        });
        created++;
        next = generatedNext;
      }
      if (r.end_date && next > r.end_date) run('UPDATE recurring_docs SET active=0 WHERE id=?', r.id);
    } catch (e) {
      run('UPDATE recurring_docs SET last_error=? WHERE id=?', String(e.message || e), r.id);
    }
  }
  return created;
}

recurring.get('/', h((req, res) => {
  const kind = req.query.kind || 'invoice';
  const cap = listHardCap();
  const total = get('SELECT COUNT(*) count FROM recurring_docs WHERE company_id=? AND kind=?', req.cid, kind).count;
  const rows = all(
    `SELECT r.*, c.name contact_name, b.name account_name,
       (CASE r.kind WHEN 'invoice' THEN (SELECT COUNT(*) FROM sales_docs WHERE recurring_id=r.id) ELSE (SELECT COUNT(*) FROM payments WHERE recurring_id=r.id) END) generated
     FROM recurring_docs r LEFT JOIN contacts c ON c.id=r.contact_id LEFT JOIN bank_accounts b ON b.id=r.account_id
     WHERE r.company_id=? AND r.kind=? ORDER BY r.active DESC, r.next_date LIMIT ?`, req.cid, kind, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/recurring', companyId: req.cid, limit: cap });
  res.json(rows.map((r) => {
    const data = JSON.parse(r.data || '{}');
    const total = r.kind === 'invoice'
      ? (data.lines || []).reduce((s, l) => s + l.quantity * l.price * (1 - (l.discount_pct || 0) / 100), 0)
      : (data.lines || []).reduce((s, l) => s + Number(l.amount || 0), 0);
    return { ...r, data: undefined, total, frequency_label: `Cada ${r.frequency_every} ${UNITS[r.frequency_unit]}` };
  }));
}));

recurring.get('/:id', h((req, res) => res.json(load(req.cid, req.params.id))));

recurring.post('/', h((req, res) => {
  const data = validate(req.cid, req.body || {});
  const id = insert('recurring_docs', { ...data, company_id: req.cid, next_date: data.start_date, created_by: req.user.id });
  runDue(req.cid); // si la fecha de inicio ya llegó, genera el primero
  res.status(201).json(load(req.cid, id));
}));

recurring.put('/:id', h((req, res) => {
  const cur = get('SELECT * FROM recurring_docs WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!cur) throw new HttpError(404, 'Registro recurrente no encontrado.');
  const data = validate(req.cid, { ...req.body, kind: cur.kind });
  // Si cambia la fecha de inicio antes de generar nada, reprograma
  const generated = get(`SELECT 1 FROM ${cur.kind === 'invoice' ? 'sales_docs' : 'payments'} WHERE recurring_id=?`, cur.id);
  update('recurring_docs', cur.id, { ...data, ...(generated ? {} : { next_date: data.start_date }) }, req.cid);
  runDue(req.cid);
  res.json(load(req.cid, cur.id));
}));

recurring.delete('/:id', h((req, res) => {
  if (!get('SELECT 1 FROM recurring_docs WHERE id=? AND company_id=?', req.params.id, req.cid)) throw new HttpError(404, 'Recurrencia no encontrada.');
  run('DELETE FROM recurring_docs WHERE id=? AND company_id=?', req.params.id, req.cid);
  res.json({ ok: true });
}));

/** Genera un documento ahora mismo (fecha de hoy) sin alterar la programación. */
recurring.post('/:id/run', h((req, res) => {
  const r = get('SELECT * FROM recurring_docs WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!r) throw new HttpError(404, 'Registro recurrente no encontrado.');
  const id = generate(r, today());
  res.status(201).json({ id, kind: r.kind });
}));
