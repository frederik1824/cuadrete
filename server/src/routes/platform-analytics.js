import { Router } from 'express';
import { all, get } from '../db.js';
import { h } from '../lib.js';
import { audit, requirePlatformAdmin } from './auth.js';
import { backfillAll } from '../analytics/backfill.js';
import { readAdminSettings, saveAdminSettings } from '../analytics/settings-admin.js';
import { evaluateCompany, runEvaluation } from '../analytics/evaluate.js';
import { businessDay } from '../analytics/constants.js';
import { getInternalCompanyIds } from '../analytics/internal-companies.js';
import {
  appliedThresholdDays,
  buildDailySeries,
  buildModuleUsage,
  readHealthReasons,
} from '../analytics/health.js';
import {
  getAtRisk,
  getCohorts,
  getFunnel,
  getModuleUsage,
  getOverview,
  getTimeseries,
} from '../analytics/metrics.js';

export const platformAnalytics = Router();
platformAnalytics.use(requirePlatformAdmin);

const cache = new Map();
const CACHE_TTL_MS = 60_000;
const VALID_STATES = ['follow_up', 'at_risk', 'inactive', 'prolonged_inactive'];
const VALID_TRENDS = ['up', 'stable', 'down', 'insufficient_data'];
const VALID_STAGES = ['registered', 'configured', 'activated', 'recurring'];

function invalidateCache() {
  cache.clear();
}

function cached(path, params, calculate) {
  const key = `${path}:${JSON.stringify(params)}`;
  const entry = cache.get(key);
  if (entry && Date.now() - entry.createdAt < CACHE_TTL_MS) return entry.value;
  const value = calculate(params);
  cache.set(key, { createdAt: Date.now(), value });
  return value;
}

function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateCommonQuery(req, res) {
  const to = String(req.query.to || businessDay());
  const fallback = new Date(`${to}T00:00:00Z`);
  fallback.setUTCDate(fallback.getUTCDate() - 29);
  const from = String(req.query.from || fallback.toISOString().slice(0, 10));
  if (!parseDate(from) || !parseDate(to) || from > to) {
    res.status(400).json({ error: 'Las fechas deben ser válidas y "desde" no puede ser posterior a "hasta".' });
    return null;
  }
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
  if (days > 399) {
    res.status(400).json({ error: 'El rango máximo permitido es de 400 días.' });
    return null;
  }
  const plan = String(req.query.plan || '');
  if (plan && !get('SELECT 1 FROM plans WHERE code=?', plan)) {
    res.status(400).json({ error: 'El plan indicado no es válido.' });
    return null;
  }
  const mode = String(req.query.mode || '');
  if (mode && !['simple', 'advanced'].includes(mode)) {
    res.status(400).json({ error: 'El modo debe ser simple o advanced.' });
    return null;
  }
  return { from, to, plan, mode };
}

function sendMetric(path, req, res, calculate, extra = {}) {
  const common = validateCommonQuery(req, res);
  if (!common) return;
  const params = { ...common, ...extra };
  res.json(cached(path, params, calculate));
}

platformAnalytics.post('/backfill', h((req, res) => {
  const counts = backfillAll();
  invalidateCache();
  audit(req, 'platform.analytics.backfill', null, {
    companies: counts.companies,
    events: counts.events,
    days: counts.days,
  });
  res.json({ ok: true, ...counts });
}));

platformAnalytics.post('/evaluate', h((req, res) => {
  const companyId = req.query.company_id ? Number(req.query.company_id) : null;
  if (companyId !== null && (!Number.isSafeInteger(companyId) || companyId <= 0)) {
    return res.status(400).json({ error: 'company_id inválido.' });
  }
  const result = companyId
    ? evaluateCompany(companyId)
    : runEvaluation({ budgetMs: 30_000, batchSize: 100 });
  invalidateCache();
  audit(req, 'platform.analytics.evaluate', companyId, {
    evaluated: result.evaluated ?? (result.skipped ? 0 : 1),
    skipped: result.skipped ? 1 : (result.skipped || 0),
    durationMs: result.durationMs || 0,
    complete: result.complete ?? true,
  });
  res.json({ ok: true, ...result });
}));

platformAnalytics.get('/settings', h((_req, res) => {
  res.json(readAdminSettings());
}));

platformAnalytics.put('/settings', h((req, res) => {
  const before = readAdminSettings();
  const settings = saveAdminSettings(req.body, req.user.id);
  invalidateCache();
  const engineChanged = JSON.stringify([before.thresholds, before.cadence_factor, before.recurring_min_active_days])
    !== JSON.stringify([settings.thresholds, settings.cadence_factor, settings.recurring_min_active_days]);
  res.json({ settings, reevaluate_recommended: engineChanged });
}));

platformAnalytics.get('/status', h((_req, res) => {
  const row = get(`SELECT COUNT(*) total,
      SUM(CASE WHEN registered_at IS NOT NULL THEN 1 ELSE 0 END) rebuilt
    FROM company_health`);
  const metadata = Object.fromEntries(all(`SELECT key,value FROM analytics_meta
    WHERE key LIKE 'last_evaluation_%' OR key='evaluation_cursor'`)
    .map((item) => [item.key, item.value]));
  const backfillAt = all("SELECT value FROM platform_settings WHERE key='analytics_last_backfill_at'")[0]?.value || null;
  res.json({
    companies_total: Number(row?.total || 0),
    companies_rebuilt: Number(row?.rebuilt || 0),
    last_backfill_at: backfillAt,
    last_evaluation_at: metadata.last_evaluation_at || null,
    last_evaluation_count: Number(metadata.last_evaluation_count || 0),
    last_evaluation_duration_ms: Number(metadata.last_evaluation_duration_ms || 0),
    evaluation_cursor: Number(metadata.evaluation_cursor || 0),
  });
}));

platformAnalytics.get('/overview', h((req, res) => {
  sendMetric('overview', req, res, getOverview);
}));

platformAnalytics.get('/funnel', h((req, res) => {
  sendMetric('funnel', req, res, getFunnel);
}));

platformAnalytics.get('/timeseries', h((req, res) => {
  const granularity = String(req.query.granularity || 'day');
  if (!['day', 'week', 'month'].includes(granularity)) {
    return res.status(400).json({ error: 'La granularidad debe ser day, week o month.' });
  }
  sendMetric('timeseries', req, res, getTimeseries, { granularity });
}));

platformAnalytics.get('/cohorts', h((req, res) => {
  const months = Number(req.query.months || 6);
  if (!Number.isInteger(months) || months < 1 || months > 12) {
    return res.status(400).json({ error: 'Los meses deben ser un número entero entre 1 y 12.' });
  }
  sendMetric('cohorts', req, res, getCohorts, { months });
}));

platformAnalytics.get('/modules', h((req, res) => {
  sendMetric('modules', req, res, getModuleUsage);
}));

platformAnalytics.get('/at-risk', h((req, res) => {
  const state = String(req.query.state || '');
  const minDays = req.query.min_days === undefined || req.query.min_days === '' ? '' : Number(req.query.min_days);
  const trend = String(req.query.trend || '');
  const stage = String(req.query.stage || '');
  const limit = req.query.limit === undefined ? 25 : Number(req.query.limit);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (state && !VALID_STATES.includes(state)) {
    return res.status(400).json({ error: 'El estado indicado no es válido.' });
  }
  if (minDays !== '' && (!Number.isInteger(minDays) || minDays < 0 || minDays > 36500)) {
    return res.status(400).json({ error: 'El mínimo de días debe ser un entero entre 0 y 36500.' });
  }
  if (trend && !VALID_TRENDS.includes(trend)) {
    return res.status(400).json({ error: 'La tendencia indicada no es válida.' });
  }
  if (stage && !VALID_STAGES.includes(stage)) {
    return res.status(400).json({ error: 'La etapa indicada no es válida.' });
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return res.status(400).json({ error: 'El límite debe ser un número entero entre 1 y 100.' });
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return res.status(400).json({ error: 'El desplazamiento debe ser un entero mayor o igual a cero.' });
  }
  sendMetric('at-risk', req, res, getAtRisk, { state, min_days: minDays, trend, stage, limit, offset });
}));

platformAnalytics.get('/companies/:id/health', h((req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Identificador inválido.' });
  const internal = getInternalCompanyIds();
  const company = get(`SELECT c.id, COALESCE(c.trade_name,c.name) name, c.created_at,
      c.ui_mode mode, p.code plan, p.name plan_name, h.*
    FROM companies c LEFT JOIN subscriptions s ON s.company_id=c.id
    LEFT JOIN plans p ON p.id=s.plan_id LEFT JOIN company_health h ON h.company_id=c.id
    WHERE c.id=?${internal.length ? ` AND c.id NOT IN (${internal.map(() => '?').join(',')})` : ''}`,
  id, ...internal);
  if (!company) return res.status(404).json({ error: 'Empresa no encontrada.' });
  const today = businessDay();
  const activity = buildDailySeries(id, today);
  const moduleUsage = buildModuleUsage(id, today);
  const reasons = readHealthReasons(company.reasons);
  const eventTypes = ['registered', 'configured', 'first_sale', 'first_payment', 'first_purchase',
    'first_inventory', 'first_pos_sale'];
  const placeholders = eventTypes.map(() => '?').join(',');
  const eventRows = all(`SELECT event_type type, occurred_at at FROM activity_events
    WHERE company_id=? AND (event_type IN (${placeholders}) OR event_type='reactivated')
    ORDER BY occurred_at`, id, ...eventTypes);
  const seenMilestones = new Set();
  const milestones = eventRows.filter((event) => {
    if (event.type === 'reactivated') return true;
    if (seenMilestones.has(event.type)) return false;
    seenMilestones.add(event.type);
    return true;
  }).map((event) => ({ type: event.type, at: event.at }));
  const fallbackMilestones = [
    ['registered', company.registered_at], ['configured', company.configured_at],
    ['activated', company.activated_at],
  ];
  for (const [type, at] of fallbackMilestones) {
    if (at && !milestones.some((event) => event.type === type)) milestones.push({ type, at });
  }
  milestones.sort((left, right) => String(left.at).localeCompare(String(right.at)));
  const stateHistory = all(`SELECT occurred_at at, meta FROM activity_events
    WHERE company_id=? AND event_type='state_changed' ORDER BY occurred_at DESC LIMIT 20`, id);
  const stateChanges = stateHistory.map((event) => {
    let transition = {};
    try { transition = JSON.parse(event.meta || '{}'); } catch { transition = {}; }
    return { at: event.at, from: transition.from || null, to: transition.to || null };
  });
  const missing = [];
  if (!company.configured_at) missing.push('Completar la configuración mínima: RNC y un producto o cliente propio.');
  if (!company.activated_at) missing.push('Registrar la primera operación significativa.');
  audit(req, 'platform.analytics.company_health.view', id, {});
  res.json({
    identity: { name: company.name, plan: company.plan_name || 'Sin plan', mode: company.mode,
      registered_at: company.registered_at || company.created_at },
    lifecycle_stage: company.lifecycle_stage || 'registered', activity_state: company.activity_state || 'new',
    primary_reason: reasons[0] || null,
    days_without_activity: company.last_significant_at
      ? Math.max(0, Math.floor((Date.now() - Date.parse(company.last_significant_at)) / 86400000)) : null,
    trend: company.trend || 'insufficient_data', median_gap_days: company.median_gap_days,
    threshold_days: appliedThresholdDays(company.activity_state, company.median_gap_days, reasons),
    milestones, activity, modules: moduleUsage.modules, never_used_modules: moduleUsage.neverUsed,
    reasons, missing, state_history: stateChanges,
    state_history_available: stateChanges.length > 0,
  });
}));
