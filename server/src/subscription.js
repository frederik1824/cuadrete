import { NOT_OPENING } from './lib/opening.js';
import { Router } from 'express';
import { all, get, insert, run, tx } from './db.js';
import { sendPlatformMail } from './mailer.js';
import { recordSchedulerError } from './ops-state.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (date) => date.toISOString().slice(0, 10);
const dateOnly = (value) => String(value).slice(0, 10);
const displayDate = (value) => dateOnly(value).split('-').reverse().join('/');

/**
 * Consumo acumulado, sin reinicio: cuenta todas las facturas (y su monto) desde que se registró la empresa.
 * Cada plan tiene un tope total de facturas o monto; el primero que se alcance activa el período de gracia.
 * (Antes el conteo se reiniciaba cada mes; se eliminó a pedido del negocio. La firma se conserva por compatibilidad.)
 */
export function cycleForDate(anchorDate) {
  return { start: dateOnly(anchorDate), end: null, next_cycle_start: null };
}

function limitPercent(value, limit) {
  return limit == null || Number(limit) <= 0 ? 0 : Math.round((Number(value || 0) / Number(limit)) * 10000) / 100;
}

export function evaluateSubscription({ plan, usage, plans = [], status = 'active', exceeded_at = null, grace_until = null, now = new Date() }) {
  const invoices = Number(usage?.invoices || 0);
  const amount = Number(usage?.amount || 0);
  const invoiceExceeded = plan?.max_invoices != null && invoices > Number(plan.max_invoices);
  const amountExceeded = plan?.max_amount != null && amount > Number(plan.max_amount);
  const exceeded = invoiceExceeded || amountExceeded;
  const invoiceWarning = plan?.max_invoices != null && invoices >= Number(plan.max_invoices) * 0.8;
  const amountWarning = plan?.max_amount != null && amount >= Number(plan.max_amount) * 0.8;
  const requiredPlan = planForUsage(usage, plans);
  let nextStatus = status;
  let nextExceededAt = exceeded_at;
  let nextGraceUntil = grace_until;
  if (status === 'suspended' || status === 'canceled') nextStatus = status;
  else if (exceeded) {
    nextStatus = 'exceeded';
    if (!nextExceededAt) {
      nextExceededAt = now.toISOString();
      nextGraceUntil = new Date(now.getTime() + 7 * DAY_MS).toISOString();
    }
    if (Date.parse(nextGraceUntil || '') <= now.getTime()) nextStatus = 'readonly';
  } else {
    nextStatus = invoiceWarning || amountWarning ? 'warning' : 'active';
    nextExceededAt = null;
    nextGraceUntil = null;
  }
  const message = requiredPlan?.code === 'custom'
    ? 'Tu consumo requiere un plan personalizado. Contacta a la empresa.'
    : nextStatus === 'readonly' || nextStatus === 'suspended' || nextStatus === 'canceled'
      ? 'La cuenta está en solo lectura. Contacta a soporte para regularizar tu suscripción.'
      : nextStatus === 'exceeded'
        ? `Superaste el límite del plan. Tu período de gracia termina el ${displayDate(nextGraceUntil)}.`
        : nextStatus === 'warning' ? 'Tu consumo se acerca al límite de tu plan.' : '';
  return {
    status: nextStatus,
    exceeded_at: nextExceededAt,
    grace_until: nextGraceUntil,
    required_plan: requiredPlan,
    percent: { invoices: limitPercent(invoices, plan?.max_invoices), amount: limitPercent(amount, plan?.max_amount) },
    message,
  };
}

function planForUsage(usage, plans) {
  return plans.find((plan) =>
    (plan.max_invoices == null || Number(usage.invoices || 0) <= plan.max_invoices)
    && (plan.max_amount == null || Number(usage.amount || 0) <= plan.max_amount)) || plans.find((plan) => plan.code === 'custom') || null;
}

export function getUsage(companyId, cycle) {
  const row = get(`SELECT COUNT(*) AS invoices, COALESCE(SUM(total), 0) AS amount
    FROM sales_docs WHERE ${NOT_OPENING} AND company_id=? AND doc_type='invoice' AND status<>'draft'
      AND ((created_at>=?) OR (created_at IS NULL AND date>=?))`,
  companyId, cycle.start, cycle.start);
  return { invoices: Number(row?.invoices || 0), amount: Number(row?.amount || 0) };
}

export function ensureCompanySubscription(companyId, now = new Date()) {
  const company = get('SELECT id, created_at FROM companies WHERE id=?', companyId);
  if (!company) return null;
  const plan = get("SELECT id FROM plans WHERE code='free'");
  const anchor = dateOnly(company.created_at || now.toISOString());
  run(`INSERT OR IGNORE INTO subscriptions (company_id, plan_id, status, cycle_anchor_day, cycle_anchor_date)
    VALUES (?, ?, 'active', ?, ?)`, companyId, plan.id, Number(anchor.slice(8, 10)), anchor);
  return get('SELECT * FROM subscriptions WHERE company_id=?', companyId);
}

/** Ya no hay ciclos que archivar (el consumo es acumulado). Se conserva por compatibilidad con el planificador. */
export function archiveEndedCycles() {
  return 0;
}

export function startUsageCycleScheduler() {
  const tick = () => { try { archiveEndedCycles(); } catch (error) { recordSchedulerError(); console.error('Error al archivar ciclos de suscripción:', error); } };
  tick();
  return setInterval(tick, 60 * 60 * 1000).unref();
}

export function assertUserSeatAvailable(companyId) {
  const seats = userSeatUsage(companyId);
  const plan = get(`SELECT p.max_users FROM subscriptions s JOIN plans p ON p.id=s.plan_id
    WHERE s.company_id=?`, companyId);
  if (plan?.max_users != null && seats >= Number(plan.max_users)) {
    const error = new Error(`Tu plan permite hasta ${plan.max_users} usuarios. Desactiva un usuario o cambia de plan para continuar.`);
    error.status = 403;
    error.code = 'user_limit';
    throw error;
  }
}

/** Cupos ocupados: usuarios activos + invitaciones pendientes vigentes (los invitados nacen inactivos hasta aceptar). */
export function userSeatUsage(companyId) {
  const active = Number(get('SELECT COUNT(*) AS n FROM users WHERE company_id=? AND active=1', companyId)?.n || 0);
  const pending = Number(get(`SELECT COUNT(DISTINCT u.id) AS n FROM users u JOIN user_invitations i ON i.user_id=u.id
    WHERE u.company_id=? AND u.active=0 AND i.used_at IS NULL AND julianday(i.expires_at)>julianday('now')`, companyId)?.n || 0);
  return active + pending;
}
export function processSubscriptionNotices(now = new Date(), send = sendPlatformMail) {
  let sent = 0;
  const companies = all(`SELECT c.id, c.name, c.email, s.status, s.grace_until, s.paid_until,
      s.cycle_anchor_date, p.name AS plan_name, p.price_usd
    FROM companies c JOIN subscriptions s ON s.company_id=c.id JOIN plans p ON p.id=s.plan_id`);
  const queue = [];
  for (const company of companies) {
    const admins = all("SELECT email FROM users WHERE company_id=? AND active=1 AND role='admin'", company.id);
    const recipients = admins.map((row) => row.email).filter(Boolean);
    if (!recipients.length) continue;
    const cycle = cycleForDate(company.cycle_anchor_date, now);
    const cycleUsage = getUsage(company.id, cycle);
    const totalUsers = Number(get('SELECT COUNT(*) AS n FROM users WHERE company_id=? AND active=1', company.id)?.n || 0);
    const plan = get('SELECT p.*,s.exceeded_at,s.grace_until FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.company_id=?', company.id);
    const evaluated = evaluateSubscription({ plan, usage: cycleUsage, plans: activePlans(), status: company.status, exceeded_at: plan.exceeded_at, grace_until: plan.grace_until, now });
    persistEvaluation(company.id, evaluated);
    const kinds = [];
    if (evaluated.status === 'warning') kinds.push(['usage_80', cycle.start]);
    if (evaluated.status === 'exceeded') kinds.push(['usage_exceeded', evaluated.grace_until]);
    if (plan?.max_users && totalUsers >= Math.ceil(plan.max_users * 0.8)) kinds.push(['users_80', `${cycle.start}:${totalUsers}`]);
    if (plan?.max_users && totalUsers > plan.max_users) kinds.push(['users_exceeded', `${cycle.start}:${totalUsers}`]);
    if (evaluated.status === 'exceeded' && evaluated.grace_until) {
      const days = Math.ceil((Date.parse(evaluated.grace_until) - now.getTime()) / DAY_MS);
      if (days <= 2 && days >= 0) kinds.push(['grace_2_days', evaluated.grace_until]);
    }
    if (evaluated.status === 'readonly') kinds.push(['readonly', cycle.start]);
    if (Number(company.price_usd) > 0 && company.paid_until) {
      const days = Math.ceil((Date.parse(company.paid_until) - now.getTime()) / DAY_MS);
      if (days === 5) kinds.push(['payment_5_days', company.paid_until]);
      if (days < 0) kinds.push(['payment_overdue', company.paid_until]);
    }
    for (const [kind, key] of kinds) {
      if (get('SELECT 1 FROM subscription_notices WHERE company_id=? AND kind=? AND period_key=?', company.id, kind, key)) continue;
      queue.push({ company, recipients, kind, key });
    }
  }
  for (const item of queue) {
    const notice = item.kind.replaceAll('_', ' ');
    for (const to of item.recipients) {
      const planUrl = `${process.env.APP_URL || 'http://localhost:5173'}/plan`;
      Promise.resolve(send({ to, subject: `Aviso de suscripción: ${item.company.name}`, text: `La cuenta de ${item.company.name} tiene este aviso: ${notice}. Consulta Mi plan: ${planUrl}` })).catch((error) => console.error('No se pudo enviar aviso de suscripción:', error));
    }
    run('INSERT OR IGNORE INTO subscription_notices(company_id,kind,period_key,sent_at) VALUES(?,?,?,?)', item.company.id, item.kind, item.key, now.toISOString());
    sent += 1;
  }
  return sent;
}

export function startSubscriptionNoticeScheduler() {
  const tick = () => { try { processSubscriptionNotices(); } catch (error) { recordSchedulerError(); console.error('Error al enviar avisos de suscripción:', error); } };
  tick();
  return setInterval(tick, 60 * 60 * 1000).unref();
}

export function requireActiveSubscription(req, res, next) {
  if (req.path.startsWith('/legal/') || req.path.startsWith('/account/')) return next();
  if (req.path === '/users' || req.path.startsWith('/users/') || req.path === '/team-activity' || req.path === '/company/logo') return next();
  if (req.path === '/tours' || req.path.startsWith('/tours/')) return next();
  if (/^\/api\/(auth|subscription|support|platform|notifications)(\/|$)/.test(req.originalUrl.split('?')[0])) return next();
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const subscription = get('SELECT s.*, p.max_invoices, p.max_amount, p.name AS plan_name FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.company_id=?', req.cid);
  if (!subscription) return next();
  const cycle = cycleForDate(subscription.cycle_anchor_date);
  const usage = getUsage(req.cid, cycle);
  const result = evaluateSubscription({ plan: subscription, usage, plans: activePlans(), status: subscription.status, exceeded_at: subscription.exceeded_at, grace_until: subscription.grace_until });
  persistEvaluation(req.cid, result);
  if (['readonly', 'suspended', 'canceled'].includes(result.status)) {
    return res.status(403).json({ error: result.message, code: 'subscription_readonly' });
  }
  next();
}

function persistEvaluation(companyId, result) {
  const current = get('SELECT status, exceeded_at, grace_until FROM subscriptions WHERE company_id=?', companyId);
  if (current && current.status === result.status && current.exceeded_at === result.exceeded_at && current.grace_until === result.grace_until) return;
  run('UPDATE subscriptions SET status=?, exceeded_at=?, grace_until=?, updated_at=? WHERE company_id=?', result.status, result.exceeded_at, result.grace_until, new Date().toISOString(), companyId);
}

function activePlans() { return all('SELECT * FROM plans WHERE active=1 ORDER BY sort_order, id'); }

export const subscription = Router();
function summary(companyId) {
  ensureCompanySubscription(companyId);
  const row = get('SELECT s.*, p.id AS plan_id, p.code, p.name, p.max_invoices, p.max_amount, p.max_users, p.price_usd FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.company_id=?', companyId);
  const cycle = cycleForDate(row.cycle_anchor_date);
  const usage = getUsage(companyId, cycle);
  const evaluated = evaluateSubscription({ plan: row, usage, plans: activePlans(), status: row.status, exceeded_at: row.exceeded_at, grace_until: row.grace_until });
  persistEvaluation(companyId, evaluated);
  return {
    plan: { id: row.plan_id, code: row.code, name: row.name }, status: evaluated.status,
    cycle: { start: cycle.start, end: cycle.end }, usage,
    limits: { max_invoices: row.max_invoices, max_amount: row.max_amount, max_users: row.max_users }, percent: evaluated.percent,
    required_plan: evaluated.required_plan, grace_until: evaluated.grace_until,
    next_cycle_start: cycle.next_cycle_start, price_usd: row.price_usd, message: evaluated.message,
    user_count: userSeatUsage(companyId),
    max_users: get('SELECT max_users FROM plans WHERE id=?', row.plan_id)?.max_users ?? null,
  };
}
subscription.get('/', (req, res) => res.json(summary(req.cid)));
subscription.get('/history', (req, res) => res.json(all('SELECT id, start_date, end_date, invoices, amount, closed_at FROM usage_cycles WHERE company_id=? ORDER BY start_date DESC', req.cid)));
subscription.get('/plans', (_req, res) => res.json(all('SELECT id, code, name, max_invoices, max_amount, max_users, price_usd, sort_order FROM plans WHERE active=1 ORDER BY sort_order, id')));
subscription.get('/payment-methods', (_req, res) => {
  const values = Object.fromEntries(all('SELECT key,value FROM platform_settings').map((row) => [row.key, row.value]));
  res.json(values);
});
subscription.get('/payments', (req, res) => res.json(all(`SELECT r.id,r.plan_id,p.name AS plan_name,r.amount_usd,r.paid_at,r.reference,r.status,r.note,r.reviewed_at,r.created_at,
    sr.receipt_number,r.platform_payment_id FROM payment_reports r JOIN plans p ON p.id=r.plan_id
    LEFT JOIN subscription_receipts sr ON sr.payment_id=r.platform_payment_id
    WHERE r.company_id=? ORDER BY r.created_at DESC,r.id DESC`, req.cid)));
subscription.get('/payments/:id/receipt.pdf', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const payment = get(`SELECT pp.*,p.name AS plan_name,c.name AS company_name,c.rnc AS company_rnc,sr.receipt_number
      FROM payment_reports r JOIN platform_payments pp ON pp.id=r.platform_payment_id
      JOIN subscription_receipts sr ON sr.payment_id=pp.id JOIN plans p ON p.id=pp.plan_id
      JOIN companies c ON c.id=pp.company_id WHERE r.id=? AND r.company_id=?`, id, req.cid);
    if (!payment) return res.status(404).json({ error: 'No se encontró el recibo.' });
    const { subscriptionReceiptPdf } = await import('./pdf.js');
    const pdf = await subscriptionReceiptPdf(payment);
    res.type('application/pdf').set('Content-Disposition', `attachment; filename="${payment.receipt_number}.pdf"`).send(pdf);
  } catch (error) { next(error); }
});
subscription.post('/payments', (req, res) => {
  const amount = Number(req.body?.amount_usd);
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Indica un monto mayor que cero.' });
  const paid = Date.parse(String(req.body?.paid_at || ''));
  if (!Number.isFinite(paid) || paid > Date.now() + DAY_MS) return res.status(400).json({ error: 'La fecha del pago no es válida.' });
  const reference = String(req.body?.reference || '').trim();
  if (!reference || reference.length > 120) return res.status(400).json({ error: 'La referencia es obligatoria y admite hasta 120 caracteres.' });
  const proof = validateProof(req.body?.proof);
  if (!proof) return res.status(400).json({ error: 'El comprobante debe ser una imagen PNG, JPEG o WEBP válida de hasta 1 MB.' });
  const pending = Number(get("SELECT COUNT(*) AS n FROM payment_reports WHERE company_id=? AND status='pending'", req.cid)?.n || 0);
  if (pending >= 5) return res.status(409).json({ error: 'Tu empresa ya tiene cinco reportes pendientes.' });
  const current = get('SELECT plan_id FROM subscriptions WHERE company_id=?', req.cid);
  const planId = Number(req.body?.plan_id || current?.plan_id);
  if (!get('SELECT id FROM plans WHERE id=? AND active=1', planId)) return res.status(400).json({ error: 'El plan seleccionado no es válido.' });
  const id = insert('payment_reports', { company_id: req.cid, user_id: req.user.id, plan_id: planId, amount_usd: amount,
    paid_at: new Date(paid).toISOString(), reference, proof, status: 'pending' });
  res.status(201).json({ id, status: 'pending' });
});

function validateProof(value) {
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(value || ''));
  if (!match || String(value).length > 1_400_000) return false;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > 1024 * 1024 || bytes.toString('base64') !== match[2]) return false;
  const png = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  return (match[1] === 'png' && png) || (['jpeg','jpg'].includes(match[1]) && jpeg) || (match[1] === 'webp' && webp) ? value : false;
}
