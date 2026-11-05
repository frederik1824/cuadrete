import { Router } from 'express';
import { all, db, dbPath, get, insert, run, tx } from '../db.js';
import { h, HttpError } from '../lib.js';
import { audit, limit, requirePlatformAdmin } from './auth.js';
import { recordActivity } from '../analytics/events.js';
import { cycleForDate, evaluateSubscription, getUsage } from '../subscription.js';
import { pendingDeletion, purgeCompany } from '../legal.js';
import { MailDeliveryError, sendPlatformMail, notifyPlatformAdmins } from '../mailer.js';
import { platformHealth } from '../alerts.js';
import { getMetrics } from '../metrics.js';
import { verifyAuditChain } from '../audit-log.js';
import { lastWalMaintenance } from '../wal-maintenance.js';
import { CONTRACTABLE_MODULES, isModuleKey } from '../modules.js';

export const platformAdmin = Router();
platformAdmin.use(requirePlatformAdmin);

platformAdmin.get('/audit-chain/verify', h((req, res) => {
  const result = verifyAuditChain();
  audit(req, 'platform.audit_chain.verified', null, { ok: result.ok, rows: result.rows, broken_count: result.broken.length });
  res.json(result);
}));
platformAdmin.get('/companies/:id/audit-log', h((req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(404, 'No se encontró la empresa.');
  if (!get('SELECT 1 FROM companies WHERE id=?', id)) throw new HttpError(404, 'No se encontró la empresa.');
  const requested = Number(req.query.limit || 100);
  const limit = Number.isFinite(requested) ? Math.max(1, Math.min(200, Math.trunc(requested))) : 100;
  const before = req.query.before_id == null ? null : Number(req.query.before_id);
  const rows = before == null
    ? all('SELECT * FROM audit_log WHERE company_id=? ORDER BY id DESC LIMIT ?', id, limit)
    : all('SELECT * FROM audit_log WHERE company_id=? AND id<? ORDER BY id DESC LIMIT ?', id, before, limit);
  audit(req, 'platform.audit_log.read', id, { limit, before_id: before, rows: rows.length });
  res.json({ rows, limit, before_id: before, next_before_id: rows.length === limit ? rows.at(-1).id : null });
}));

const mailTestHits = new Map();
platformAdmin.post('/mail/test', h(async (req, res) => {
  const key = String(req.user.email || '').toLowerCase();
  limit(`platform-mail-test:${key}`, 3, 60 * 60 * 1000, res);
  const previous = mailTestHits.get(key) || 0;
  if (Date.now() - previous < 60 * 1000) throw new HttpError(429, 'Espera un minuto antes de enviar otra prueba.');
  let result;
  try { result = await sendPlatformMail({ to: req.user.email, subject: 'Prueba de correo CUÁDRATE', template: { title: 'Prueba de correo', paragraphs: ['El envío de correos de la plataforma CUÁDRATE funciona correctamente.'] } }); }
  catch (error) { if (error instanceof MailDeliveryError) throw new HttpError(502, error.adminMessage); throw error; }
  if (result?.skipped) throw new HttpError(400, 'El correo no se envió: agrega la dirección del superadministrador a STAGING_MAIL_ALLOWLIST.');
  mailTestHits.set(key, Date.now());
  audit(req, 'platform.mail.test_sent');
  res.json({ ok: true, message: `Correo de prueba enviado a ${req.user.email}.` });
}));

platformAdmin.get('/health', (_req, res) => res.json(platformHealth()));
platformAdmin.get('/metrics', (req, res) => res.json(getMetrics({
  walPath: `${dbPath}-wal`, db, dbPath, lastWalMaintenance,
  reset: req.query.reset === '1',
})));

const billingSettingKeys = ['bank_name', 'account_type', 'account_number', 'account_holder', 'rnc', 'suggested_reference', 'billing_email', 'currency'];
platformAdmin.get('/billing/settings', (_req, res) => {
  res.json(Object.fromEntries(all('SELECT key,value FROM platform_settings').map((row) => [row.key, row.value])));
});
platformAdmin.put('/billing/settings', h((req, res) => {
  const values = {};
  for (const key of billingSettingKeys) {
    if (!(key in (req.body || {}))) continue;
    const value = String(req.body[key] ?? '').trim();
    if (value.length > 500) throw new HttpError(400, 'Cada dato admite hasta 500 caracteres.');
    values[key] = value;
    run('INSERT INTO platform_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);
  }
  audit(req, 'platform.billing.settings.updated', null, { keys: Object.keys(values) });
  res.json(Object.fromEntries(all('SELECT key,value FROM platform_settings')));
}));
platformAdmin.get('/billing/reports', h((req, res) => {
  const { page, limit, offset } = pageParams(req);
  const status = String(req.query.status || 'pending');
  if (!['pending', 'approved', 'rejected', 'all'].includes(status)) throw new HttpError(400, 'Estado de pago no válido.');
  const where = status === 'all' ? '' : 'WHERE r.status=?';
  const params = status === 'all' ? [] : [status];
  const total = Number(get(`SELECT COUNT(*) AS total FROM payment_reports r ${where}`, ...params).total);
  const reports = all(`SELECT r.id,r.company_id,c.name AS company_name,r.user_id,u.name AS user_name,
      r.plan_id,p.name AS plan_name,r.amount_usd,r.paid_at,r.reference,r.status,r.reviewed_by,r.reviewed_at,r.note,r.created_at,r.proof
    FROM payment_reports r JOIN companies c ON c.id=r.company_id JOIN users u ON u.id=r.user_id
    JOIN plans p ON p.id=r.plan_id ${where} ORDER BY r.created_at DESC,r.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  res.json({ reports, page, limit, total });
}));
platformAdmin.post('/billing/reports/:id/review', h((req, res) => {
  const id = idParam(req.params.id);
  const report = get(`SELECT r.*,c.email AS company_email,c.name AS company_name,p.name AS plan_name
    FROM payment_reports r JOIN companies c ON c.id=r.company_id JOIN plans p ON p.id=r.plan_id WHERE r.id=?`, id);
  if (!report) throw new HttpError(404, 'No se encontró el reporte de pago.');
  if (report.status !== 'pending') throw new HttpError(409, 'Este reporte ya fue revisado.');
  const action = req.body?.action;
  if (!['approve','reject'].includes(action)) throw new HttpError(400, 'Selecciona aprobar o rechazar.');
  const note = shortText(req.body?.note, 'La nota', 1000);
  const now = new Date().toISOString();
  let receiptNumber = null;
  let paymentId = null;
  tx(() => {
    if (action === 'approve') {
      const payment = recordPlatformPayment({ companyId: report.company_id, planId: report.plan_id,
        amount: report.amount_usd, paidAt: report.paid_at, method: 'manual', reference: report.reference,
        note, actorId: req.user.id, now });
      paymentId = payment.paymentId;
      receiptNumber = payment.receiptNumber;
    }
    run('UPDATE payment_reports SET status=?,reviewed_by=?,reviewed_at=?,note=?,platform_payment_id=? WHERE id=?', action === 'approve' ? 'approved' : 'rejected', req.user.id, now, note, paymentId, id);
  });
  audit(req, `platform.payment_report.${action === 'approve' ? 'approved' : 'rejected'}`, report.company_id, { report_id: id, amount_usd: report.amount_usd, receipt_number: receiptNumber, note });
  const planUrl = `${process.env.APP_URL || 'http://localhost:5173'}/plan`;
  const text = action === 'approve' ? `Tu pago de ${report.amount_usd} USD fue aprobado. Recibo ${receiptNumber}. Descárgalo desde Mi plan: ${planUrl}` : `Tu reporte de pago fue rechazado.${note ? ` Motivo: ${note}` : ''} Consulta Mi plan: ${planUrl}`;
  if (report.company_email) sendPlatformMail({ to: report.company_email, subject: action === 'approve' ? 'Pago de suscripción aprobado' : 'Reporte de pago rechazado', text }).catch(() => {});
  res.json({ id, status: action === 'approve' ? 'approved' : 'rejected', receipt_number: receiptNumber });
}));
platformAdmin.get('/payments/:id/receipt.pdf', h(async (req, res) => {
  const id = idParam(req.params.id);
  const payment = get(`SELECT pp.*,p.name AS plan_name,c.name AS company_name,c.rnc AS company_rnc,sr.receipt_number
    FROM platform_payments pp JOIN plans p ON p.id=pp.plan_id JOIN companies c ON c.id=pp.company_id
    JOIN subscription_receipts sr ON sr.payment_id=pp.id WHERE pp.id=?`, id);
  if (!payment) throw new HttpError(404, 'No se encontró el recibo.');
  const { subscriptionReceiptPdf } = await import('../pdf.js');
  const pdf = await subscriptionReceiptPdf(payment);
  res.type('application/pdf').set('Content-Disposition', `attachment; filename="${payment.receipt_number}.pdf"`).send(pdf);
}));

platformAdmin.get('/pending-deletion', h((_req, res) => res.json({ companies: pendingDeletion() })));
platformAdmin.post('/companies/:id/purge', h((req, res) => {
  const id = idParam(req.params.id);
  if (req.body?.confirm !== `ELIMINAR EMPRESA ${id}`) throw new HttpError(400, `Escribe ELIMINAR EMPRESA ${id} para confirmar.`);
  purgeCompany(id, req.user.id, 'manual');
  notifyPlatformAdmins('purga de empresa', req);
  res.json({ ok: true });
}));

function pageParams(req) {
  const requestedPage = Number(req.query.page);
  const requestedLimit = Number(req.query.limit);
  const page = Number.isFinite(requestedPage) ? Math.max(1, Math.floor(requestedPage)) : 1;
  const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, Math.floor(requestedLimit))) : 25;
  return { page, limit, offset: (page - 1) * limit };
}

function idParam(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Identificador no válido.');
  return id;
}

// Fecha ISO válida o null; las fechas libres rompían la comparación de la gracia (NaN nunca vence).
function isoOrNull(value, label) {
  if (value == null || value === '') return null;
  const time = Date.parse(String(value));
  if (!Number.isFinite(time)) throw new HttpError(400, `${label} no es una fecha válida.`);
  return new Date(time).toISOString();
}
function shortText(value, label, max) {
  if (value == null || value === '') return null;
  const text = String(value);
  if (text.length > max) throw new HttpError(400, `${label} admite hasta ${max} caracteres.`);
  return text;
}

function createSubscriptionReceipt(paymentId, now) {
  const yearCount = Number(get("SELECT COUNT(*) AS n FROM subscription_receipts WHERE substr(created_at,1,4)=?", now.slice(0, 4))?.n || 0);
  const receiptNumber = `REC-${now.slice(0,4)}-${String(yearCount + 1).padStart(6,'0')}`;
  insert('subscription_receipts', { payment_id: paymentId, receipt_number: receiptNumber, created_at: now });
  return receiptNumber;
}

function companyRow(id) {
  return get(`SELECT c.id, c.name, c.trade_name, c.rnc, c.email, c.created_at,
      s.id AS subscription_id, s.status, s.cycle_anchor_date, s.paid_until, s.grace_until,
      s.exceeded_at, s.notes, p.id AS plan_id, p.code AS plan_code, p.name AS plan_name,
      p.max_invoices, p.max_amount, p.price_usd
    FROM companies c
    LEFT JOIN subscriptions s ON s.company_id = c.id
    LEFT JOIN plans p ON p.id = s.plan_id
    WHERE c.id = ?`, id);
}

function recordPlatformPayment({ companyId, planId, amount, paidAt, method, reference, note, actorId, now }) {
  const subscription = companyRow(companyId);
  const nextCode = get('SELECT code FROM plans WHERE id=?', planId)?.code;
  const periodStartDate = subscription.paid_until && Date.parse(subscription.paid_until) > Date.parse(now)
    ? new Date(subscription.paid_until)
    : new Date(now);
  const periodStart = periodStartDate.toISOString().slice(0, 10);
  periodStartDate.setUTCMonth(periodStartDate.getUTCMonth() + 1);
  const periodEnd = periodStartDate.toISOString().slice(0, 10);
  const paymentId = insert('platform_payments', {
    company_id: companyId, plan_id: planId, amount_usd: amount, paid_at: paidAt,
    period_start: periodStart, period_end: periodEnd, method, reference, note, recorded_by: actorId,
  });
  const receiptNumber = createSubscriptionReceipt(paymentId, now);
  run(`UPDATE subscriptions SET plan_id=?,paid_until=?,
      status=CASE WHEN status IN ('suspended','canceled') THEN status ELSE 'active' END,
      grace_until=NULL,exceeded_at=NULL,updated_at=? WHERE company_id=?`,
  planId, `${periodEnd}T23:59:59.999Z`, now, companyId);
  if (subscription.plan_code !== nextCode) recordActivity(companyId, 'plan_changed', { module: 'settings', meta: { from_plan_code: subscription.plan_code || null, to_plan_code: nextCode || null }, dedupeKey: `plan_changed:${now}` });
  return { paymentId, receiptNumber, periodStart, periodEnd };
}

function latestActivity(companyId) {
  return get(`SELECT MAX(last_seen) AS last_activity FROM (
      SELECT MAX(s.created_at) AS last_seen
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.company_id = ?
      UNION ALL
      SELECT MAX(d.created_at) AS last_seen FROM sales_docs d WHERE d.company_id = ?
    )`, companyId, companyId)?.last_activity || null;
}

function enrichedCompany(row) {
  const cycle = cycleForDate(row.cycle_anchor_date || row.created_at);
  const usage = getUsage(row.id, cycle);
  const plans = all('SELECT * FROM plans WHERE active = 1 ORDER BY sort_order, id');
  const evaluated = evaluateSubscription({
    plan: row,
    usage,
    plans,
    status: row.status || 'active',
    exceeded_at: row.exceeded_at,
    grace_until: row.grace_until,
  });
  const userCount = get('SELECT COUNT(*) AS total FROM users WHERE company_id = ?', row.id)?.total || 0;
  const ownerEmailVerified = get(`SELECT email_verified_at FROM users
    WHERE company_id = ? ORDER BY id LIMIT 1`, row.id)?.email_verified_at;

  return {
    ...row,
    // Estado evaluado con el consumo actual (el guardado solo se recalcula cuando la empresa hace peticiones).
    status: evaluated.status,
    cycle,
    usage,
    required_plan: evaluated.required_plan,
    percent: evaluated.percent,
    last_activity: latestActivity(row.id),
    user_count: Number(userCount),
    email_verified: Boolean(ownerEmailVerified),
  };
}

function companyFilters(req) {
  const where = [];
  const params = [];
  if (req.query.q) {
    const query = `%${String(req.query.q).slice(0, 100)}%`;
    where.push('(c.name LIKE ? OR c.rnc LIKE ? OR c.email LIKE ?)');
    params.push(query, query, query);
  }
  if (req.query.plan) {
    where.push('p.code = ?');
    params.push(String(req.query.plan));
  }
  if (req.query.status) {
    where.push('s.status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.verified === 'true') {
    where.push(`(SELECT vu.email_verified_at FROM users vu
      WHERE vu.company_id = c.id ORDER BY vu.id LIMIT 1) IS NOT NULL`);
  }
  if (req.query.verified === 'false') {
    where.push(`(SELECT vu.email_verified_at FROM users vu
      WHERE vu.company_id = c.id ORDER BY vu.id LIMIT 1) IS NULL`);
  }
  return { clause: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

function companiesFor(req) {
  const { clause, params } = companyFilters(req);
  const rows = all(`SELECT c.id FROM companies c
    LEFT JOIN subscriptions s ON s.company_id = c.id
    LEFT JOIN plans p ON p.id = s.plan_id ${clause}
    ORDER BY c.created_at DESC, c.id DESC`, ...params);
  return rows.map(({ id }) => enrichedCompany(companyRow(id)));
}

platformAdmin.get('/overview', h((_req, res) => {
  const total = Number(get('SELECT COUNT(*) AS total FROM companies').total);
  const since = new Date();
  since.setUTCDate(1);
  since.setUTCMonth(since.getUTCMonth() - 11);
  since.setUTCHours(0, 0, 0, 0);

  const monthlyRows = all(`SELECT substr(created_at, 1, 7) AS month, COUNT(*) AS total
    FROM companies WHERE created_at >= ? GROUP BY month`, since.toISOString().slice(0, 10));
  const monthCounts = new Map(monthlyRows.map((row) => [row.month, Number(row.total)]));
  const newByMonth = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + index, 1));
    const month = date.toISOString().slice(0, 7);
    return { month, total: monthCounts.get(month) || 0 };
  });

  const companies = all('SELECT id FROM companies').map(({ id }) => enrichedCompany(companyRow(id)));
  // Sesión iniciada o factura creada en los últimos 30 días cuenta como actividad.
  const active = companies.filter((company) => company.last_activity
    && Date.parse(company.last_activity) >= Date.now() - (30 * 24 * 60 * 60 * 1000)).length;
  const byPlan = all(`SELECT p.code, p.name, COUNT(*) AS total
    FROM subscriptions s JOIN plans p ON p.id = s.plan_id
    GROUP BY p.id ORDER BY p.sort_order, p.id`);
  const byStatus = all('SELECT status, COUNT(*) AS total FROM subscriptions GROUP BY status');
  const expectedMonthlyUsd = companies
    .filter((company) => ['active', 'warning', 'exceeded'].includes(company.status)
      && company.price_usd != null && company.price_usd > 0)
    .reduce((sum, company) => sum + Number(company.price_usd), 0);
  const openTickets = Number(get(`SELECT COUNT(*) AS total FROM support_tickets
    WHERE status IN ('open', 'in_progress', 'waiting_customer')`).total);
  const atRisk = companies
    .filter((company) => ['warning', 'exceeded', 'readonly'].includes(company.status))
    .map((company) => ({
      id: company.id,
      name: company.name,
      email: company.email,
      status: company.status,
      plan_name: company.plan_name,
      usage: company.usage,
      cycle: company.cycle,
    }));

  res.json({
    total_companies: total,
    new_by_month: newByMonth,
    active_companies: active,
    inactive_companies: total - active,
    by_plan: byPlan,
    by_status: byStatus,
    expected_monthly_usd: expectedMonthlyUsd,
    at_risk: atRisk,
    open_tickets: openTickets,
  });
}));

platformAdmin.get('/companies', h((req, res) => {
  const { page, limit, offset } = pageParams(req);
  const { clause, params } = companyFilters(req);
  const joins = `FROM companies c
    LEFT JOIN subscriptions s ON s.company_id = c.id
    LEFT JOIN plans p ON p.id = s.plan_id`;
  const total = Number(get(`SELECT COUNT(*) AS total ${joins} ${clause}`, ...params).total);
  const ids = all(`SELECT c.id ${joins} ${clause}
    ORDER BY c.created_at DESC, c.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  res.json({ companies: ids.map(({ id }) => enrichedCompany(companyRow(id))), page, limit, total });
}));

platformAdmin.get('/companies.csv', h((req, res) => {
  audit(req, 'platform.companies.exported');
  const rows = companiesFor(req);
  // Un nombre de empresa como «=HYPERLINK(...)» se ejecutaría al abrir el CSV en Excel: se neutraliza con un apóstrofo.
  const escape = (value) => {
    const text = String(value ?? '');
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const headings = ['ID', 'Empresa', 'RNC', 'Correo', 'Plan', 'Estado', 'Facturas acumuladas',
    'Monto acumulado RD$', 'Última actividad', 'Registro', 'Correo verificado', 'Usuarios'];
  const values = rows.map((company) => [
    company.id, company.name, company.rnc, company.email, company.plan_name, company.status,
    company.usage.invoices, company.usage.amount, company.last_activity, company.created_at,
    company.email_verified ? 'Sí' : 'No', company.user_count,
  ]);
  const csv = [headings, ...values].map((line) => line.map(escape).join(',')).join('\r\n');
  res.type('text/csv; charset=utf-8').send(`\ufeff${csv}`);
}));

platformAdmin.get('/companies/:id', h((req, res) => {
  const id = idParam(req.params.id);
  audit(req, 'platform.company.viewed', id);
  const row = companyRow(id);
  if (!row) throw new HttpError(404, 'No se encontró la empresa.');

  const company = enrichedCompany(row);
  const users = all(`SELECT u.id, u.name, u.email, COALESCE(rp.name, u.role) AS role,
      u.active, u.email_verified_at, MAX(s.created_at) AS last_access
    FROM users u
    LEFT JOIN role_profiles rp ON rp.id = u.profile_id
    LEFT JOIN sessions s ON s.user_id = u.id
    WHERE u.company_id = ? GROUP BY u.id ORDER BY u.id`, id);
  const subscriptionHistory = all(`SELECT id, start_date, end_date, invoices, amount, closed_at
    FROM usage_cycles WHERE company_id = ? ORDER BY start_date DESC`, id);
  const payments = all(`SELECT pp.*, p.name AS plan_name, sr.receipt_number FROM platform_payments pp
    JOIN plans p ON p.id = pp.plan_id LEFT JOIN subscription_receipts sr ON sr.payment_id=pp.id WHERE pp.company_id = ?
    ORDER BY pp.paid_at DESC, pp.id DESC`, id);
  const tickets = all(`SELECT id, subject, category, priority, status, created_at, last_message_at
    FROM support_tickets WHERE company_id = ? ORDER BY last_message_at DESC LIMIT 100`, id);
  res.json({ company, users, subscription_history: subscriptionHistory, payments, tickets });
}));

platformAdmin.put('/companies/:id/subscription', h((req, res) => {
  const id = idParam(req.params.id);
  const old = companyRow(id);
  if (!old) throw new HttpError(404, 'No se encontró la empresa.');
  const { plan_id: planId, status, grace_until: graceUntil, notes } = req.body || {};
  const plan = planId != null
    ? get('SELECT id FROM plans WHERE id = ? AND active = 1', Number(planId))
    : get('SELECT id FROM plans WHERE code = ? AND active = 1', String(req.body?.plan || old.plan_code));
  if (!plan) throw new HttpError(400, 'Plan no válido.');
  if (status != null && !['active', 'suspended', 'canceled'].includes(status)) {
    throw new HttpError(400, 'Estado de suscripción no válido.');
  }

  const graceValue = Object.hasOwn(req.body || {}, 'grace_until') ? isoOrNull(graceUntil, 'La fecha de gracia') : old.grace_until;
  const noteValue = Object.hasOwn(req.body || {}, 'notes') ? shortText(notes, 'La nota', 2000) : old.notes;
  run(`UPDATE subscriptions SET plan_id = ?, status = COALESCE(?, status), grace_until = ?,
      notes = ?, updated_at = ? WHERE company_id = ?`,
  plan.id, status ?? null, graceValue, noteValue, new Date().toISOString(), id);
  if (old.plan_id !== plan.id) recordActivity(id, 'plan_changed', { module: 'settings', meta: { from_plan_code: old.plan_code || null, to_plan_code: get('SELECT code FROM plans WHERE id=?', plan.id)?.code || null }, dedupeKey: `plan_changed:${new Date().toISOString()}` });
  audit(req, 'platform.subscription.updated', id, {
    plan_id: plan.id,
    status: status ?? old.status,
    grace_until: graceValue,
    notes: noteValue,
  });
  res.json({ subscription: companyRow(id) });
}));

function moduleList(id) {
  const rows = new Map(all('SELECT module_key, enabled, updated_at, updated_by FROM company_modules WHERE company_id=?', id).map((r) => [r.module_key, r]));
  return CONTRACTABLE_MODULES.map(({ key, label }) => {
    const row = rows.get(key);
    return { key, label, enabled: row?.enabled === 1, updated_at: row?.updated_at || null, updated_by: row?.updated_by || null };
  });
}
platformAdmin.get('/companies/:id/modules', h((req, res) => {
  const id = idParam(req.params.id);
  if (!companyRow(id)) throw new HttpError(404, 'No se encontró la empresa.');
  res.json({ modules: moduleList(id) });
}));
platformAdmin.put('/companies/:id/modules', h((req, res) => {
  const id = idParam(req.params.id);
  if (!companyRow(id)) throw new HttpError(404, 'No se encontró la empresa.');
  const { module_key: key, enabled } = req.body || {};
  if (!isModuleKey(key)) throw new HttpError(400, 'Módulo no válido.');
  if (typeof enabled !== 'boolean') throw new HttpError(400, 'El estado del módulo debe ser verdadero o falso.');
  const notes = shortText(req.body?.notes, 'La nota', 500);
  tx(() => {
    const from = get('SELECT enabled FROM company_modules WHERE company_id=? AND module_key=?', id, key)?.enabled === 1;
    run(`INSERT INTO company_modules(company_id, module_key, enabled, updated_by, updated_at, notes) VALUES(?,?,?,?,datetime('now'),?)
      ON CONFLICT(company_id, module_key) DO UPDATE SET enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=excluded.updated_at, notes=excluded.notes`,
    id, key, enabled ? 1 : 0, req.user?.email || null, notes);
    audit(req, 'platform.modules.updated', id, { module_key: key, from, to: enabled, notes });
  });
  res.json({ modules: moduleList(id) });
}));

platformAdmin.post('/companies/:id/payments', h((req, res) => {
  const id = idParam(req.params.id);
  const subscription = companyRow(id);
  if (!subscription) throw new HttpError(404, 'No se encontró la empresa.');
  const amount = Number(req.body?.amount_usd);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new HttpError(400, 'El monto debe ser un número no negativo.');
  }
  const planId = Number(req.body?.plan_id || subscription.plan_id);
  const plan = get('SELECT * FROM plans WHERE id = ?', planId);
  if (!plan) throw new HttpError(400, 'Plan no válido.');

  const paidAt = isoOrNull(req.body?.paid_at, 'La fecha del pago') || new Date().toISOString();
  const now = new Date().toISOString();
  const payment = tx(() => recordPlatformPayment({ companyId: id, planId: plan.id, amount, paidAt,
    method: shortText(req.body?.method, 'El método', 60) || 'manual',
    reference: shortText(req.body?.reference, 'La referencia', 120),
    note: shortText(req.body?.note, 'La nota', 2000), actorId: req.user.id, now }));
  const { paymentId, receiptNumber, periodStart, periodEnd } = payment;
  audit(req, 'platform.payment.recorded', id, {
    payment_id: paymentId,
    receipt_number: receiptNumber,
    amount_usd: amount,
    plan_id: plan.id,
    period_start: periodStart,
    period_end: periodEnd,
  });
  res.status(201).json({
    payment: { ...get('SELECT * FROM platform_payments WHERE id = ?', paymentId), receipt_number: receiptNumber },
    subscription: companyRow(id),
  });
}));

platformAdmin.get('/payments', h((req, res) => {
  const { page, limit, offset } = pageParams(req);
  const where = [];
  const params = [];
  if (req.query.company_id) {
    where.push('pp.company_id = ?');
    params.push(idParam(req.query.company_id));
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number(get(`SELECT COUNT(*) AS total FROM platform_payments pp ${clause}`, ...params).total);
  const payments = all(`SELECT pp.*, c.name AS company_name, p.name AS plan_name, sr.receipt_number
    FROM platform_payments pp JOIN companies c ON c.id = pp.company_id
    JOIN plans p ON p.id = pp.plan_id LEFT JOIN subscription_receipts sr ON sr.payment_id=pp.id ${clause}
    ORDER BY pp.paid_at DESC, pp.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  const pending = all(`SELECT c.id AS company_id, c.name AS company_name, s.paid_until,
      p.name AS plan_name, p.price_usd FROM subscriptions s
    JOIN companies c ON c.id = s.company_id JOIN plans p ON p.id = s.plan_id
    WHERE p.price_usd > 0 AND (s.paid_until IS NULL OR s.paid_until < date('now'))
      AND s.status NOT IN ('suspended', 'canceled') ORDER BY s.paid_until`)
    .map((row) => ({ ...row, state: row.paid_until ? 'vencido' : 'pendiente' }));
  res.json({ payments, pending, page, limit, total });
}));

platformAdmin.get('/plans', (_req, res) => {
  res.json(all(`SELECT id, code, name, max_invoices, max_amount, max_users, price_usd, sort_order, active
    FROM plans ORDER BY sort_order, id`));
});

platformAdmin.put('/plans/:id', h((req, res) => {
  const id = idParam(req.params.id);
  const old = get('SELECT * FROM plans WHERE id = ?', id);
  if (!old) throw new HttpError(404, 'No se encontró el plan.');

  const body = req.body || {};
  const fields = ['max_invoices', 'max_amount', 'max_users', 'price_usd', 'active'];
  const changes = {};
  for (const field of fields) {
    if (!(field in body)) continue;
    const value = body[field];
    if (field === 'active') {
      if (![0, 1, true, false].includes(value)) throw new HttpError(400, 'El estado activo no es válido.');
      changes[field] = Number(Boolean(value));
    } else if (value === null && ['max_invoices', 'max_amount', 'max_users', 'price_usd'].includes(field)) {
      changes[field] = null;
    } else if (value === null || !Number.isFinite(Number(value)) || Number(value) < 0
      || (['max_invoices', 'max_users'].includes(field) && !Number.isInteger(Number(value)))) {
      throw new HttpError(400, 'Los topes y precios deben ser números no negativos; los límites de facturas y usuarios deben ser enteros.');
    } else {
      changes[field] = Number(value);
    }
  }
  if (!Object.keys(changes).length) throw new HttpError(400, 'Indica al menos un campo para actualizar.');

  const nextInvoices = changes.max_invoices ?? old.max_invoices;
  const nextAmount = changes.max_amount ?? old.max_amount;
  const ordered = all('SELECT id, sort_order, max_invoices, max_amount, max_users FROM plans ORDER BY sort_order, id');
  const index = ordered.findIndex((plan) => plan.id === id);
  const previous = ordered[index - 1];
  const next = ordered[index + 1];
  const growsPast = (left, right, field) => left?.[field] != null && right != null && left[field] > right;
  const shrinksBefore = (left, right, field) => right?.[field] != null && left != null && right[field] < left;
  const nextUsers = changes.max_users ?? old.max_users;
  if (previous && (growsPast(previous, nextInvoices, 'max_invoices') || growsPast(previous, nextAmount, 'max_amount') || growsPast(previous, nextUsers, 'max_users'))
    || next && (shrinksBefore(nextInvoices, next, 'max_invoices') || shrinksBefore(nextAmount, next, 'max_amount') || shrinksBefore(nextUsers, next, 'max_users'))) {
    throw new HttpError(400, 'Los topes deben crecer progresivamente según el orden de los planes.');
  }

  run(`UPDATE plans SET ${Object.keys(changes).map((field) => `${field} = ?`).join(', ')} WHERE id = ?`,
    ...Object.values(changes), id);
  audit(req, 'platform.plan.updated', null, { plan_id: id, changes });
  res.json(get(`SELECT id, code, name, max_invoices, max_amount, max_users, price_usd, sort_order, active
    FROM plans WHERE id = ?`, id));
}));
