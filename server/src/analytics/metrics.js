import { all, get } from '../db.js';
import { MODULE_BITS, MODULE_LABELS } from './constants.js';
import { getInternalCompanyIds } from './internal-companies.js';

const BASE = ` FROM companies c
  LEFT JOIN company_health h ON h.company_id=c.id
  LEFT JOIN subscriptions s ON s.company_id=c.id
  LEFT JOIN plans p ON p.id=s.plan_id `;
const RATIO = (value, total) => total ? Math.round(value * 1000 / total) / 10 : 0;

function filters(params, companyAlias = 'c') {
  const clauses = [];
  const args = [];
  const internalIds = getInternalCompanyIds();
  if (internalIds.length) {
    clauses.push(`${companyAlias}.id NOT IN (${internalIds.map(() => '?').join(',')})`);
    args.push(...internalIds);
  }
  if (params.plan) {
    clauses.push('p.code=?');
    args.push(params.plan);
  }
  if (params.mode) {
    clauses.push('c.ui_mode=?');
    args.push(params.mode);
  }
  return { sql: clauses.length ? ` AND ${clauses.join(' AND ')}` : '', args };
}

function number(value) {
  return Number(value || 0);
}

function ratio(value, total) {
  return RATIO(number(value), number(total));
}

function dateAdd(date, days) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function periodKey(day, granularity) {
  if (granularity === 'day') return day;
  if (granularity === 'month') return day.slice(0, 7);
  const date = new Date(`${day}T00:00:00Z`);
  const weekday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - weekday);
  return date.toISOString().slice(0, 10);
}

function periodsBetween(from, to, granularity) {
  const periods = [];
  let day = from;
  while (day <= to) {
    const key = periodKey(day, granularity);
    if (periods.at(-1) !== key) periods.push(key);
    day = dateAdd(day, granularity === 'day' ? 1 : 7);
    if (granularity === 'month') {
      const date = new Date(`${periods.at(-1)}-01T00:00:00Z`);
      date.setUTCMonth(date.getUTCMonth() + 1);
      day = date.toISOString().slice(0, 10);
    }
  }
  return periods;
}

export function getOverview(params) {
  const filter = filters(params);
  const totals = get(`SELECT COUNT(*) total,
      SUM(date(c.created_at, '-4 hours') BETWEEN ? AND ?) new_companies,
      SUM(h.configured_at IS NOT NULL) configured,
      SUM(h.activated_at IS NOT NULL) activated,
      SUM(h.activity_state IN ('inactive','prolonged_inactive')) inactive,
      SUM(h.activity_state='at_risk') at_risk
    ${BASE} WHERE 1=1 ${filter.sql}`, params.from, params.to, ...filter.args) || {};
  const registered = number(totals.new_companies);
  const activatedInCohort = number(get(`SELECT COUNT(*) count ${BASE}
    WHERE date(c.created_at, '-4 hours') BETWEEN ? AND ? AND h.first_significant_at IS NOT NULL ${filter.sql}`,
  params.from, params.to, ...filter.args)?.count);
  const activeCount = (days) => number(get(`SELECT COUNT(DISTINCT d.company_id) count
    FROM company_activity_daily d JOIN companies c ON c.id=d.company_id
    LEFT JOIN subscriptions s ON s.company_id=c.id LEFT JOIN plans p ON p.id=s.plan_id
    WHERE d.day BETWEEN ? AND ? AND d.significant_ops>0 ${filter.sql}`,
  dateAdd(params.to, -(days - 1)), params.to, ...filter.args)?.count);
  // Retención N: empresas con edad N+6 días que operaron entre el día N y N+6.
  const retention = (age) => {
    const eligibleEnd = dateAdd(params.to, -(age + 6));
    const eligible = number(get(`SELECT COUNT(*) count FROM companies c
      LEFT JOIN subscriptions s ON s.company_id=c.id LEFT JOIN plans p ON p.id=s.plan_id
      WHERE date(c.created_at, '-4 hours') BETWEEN ? AND ? ${filter.sql}`,
    params.from, eligibleEnd, ...filter.args)?.count);
    const retained = number(get(`SELECT COUNT(DISTINCT c.id) count FROM companies c
      JOIN company_activity_daily d ON d.company_id=c.id
      LEFT JOIN subscriptions s ON s.company_id=c.id LEFT JOIN plans p ON p.id=s.plan_id
      WHERE date(c.created_at, '-4 hours') BETWEEN ? AND ?
        AND d.day BETWEEN date(c.created_at, '-4 hours', '+${age} days')
        AND date(c.created_at, '-4 hours', '+${age + 6} days')
        AND d.significant_ops>0 ${filter.sql}`,
    params.from, eligibleEnd, ...filter.args)?.count);
    return { count: retained, eligible, rate: eligible ? RATIO(retained, eligible) : null };
  };
  const plans = all(`SELECT COALESCE(p.code,'sin_plan') code,
      COALESCE(p.name,'Sin plan') name, COALESCE(p.name,'Sin plan') plan_name,
      COUNT(*) count ${BASE} WHERE 1=1 ${filter.sql} GROUP BY p.code,p.name`, ...filter.args);
  const modes = all(`SELECT COALESCE(c.ui_mode,'sin_modo') mode, COUNT(*) count
    ${BASE} WHERE 1=1 ${filter.sql} GROUP BY c.ui_mode`, ...filter.args);
  const users = all(`SELECT COUNT(u.id) count ${BASE}
    LEFT JOIN users u ON u.company_id=c.id WHERE 1=1 ${filter.sql} GROUP BY c.id`, ...filter.args)
    .map((row) => number(row.count)).sort((a, b) => a - b);
  const middle = Math.floor(users.length / 2);
  const median = users.length ? users.length % 2 ? users[middle] : (users[middle - 1] + users[middle]) / 2 : 0;
  const meta = get("SELECT value FROM analytics_meta WHERE key='instrumented_since'")?.value || null;
  const reactivated = number(get(`SELECT COUNT(*) count FROM activity_events e JOIN companies c ON c.id=e.company_id
    LEFT JOIN subscriptions s ON s.company_id=c.id LEFT JOIN plans p ON p.id=s.plan_id
    WHERE e.event_type='reactivated' AND date(e.occurred_at, '-4 hours') BETWEEN ? AND ? ${filter.sql}`,
  params.from, params.to, ...filter.args)?.count);
  const conversions = number(get(`SELECT COUNT(*) count FROM activity_events e JOIN companies c ON c.id=e.company_id
    LEFT JOIN subscriptions s ON s.company_id=c.id LEFT JOIN plans p ON p.id=s.plan_id
    WHERE e.event_type='plan_changed' AND date(e.occurred_at) BETWEEN ? AND ?
      AND json_extract(e.meta,'$.from_plan_code')='free'
      AND json_extract(e.meta,'$.to_plan_code')<>'free' ${filter.sql}`,
  params.from, params.to, ...filter.args)?.count);
  const total = number(totals.total);
  const historyDays = meta ? Math.floor((Date.now() - Date.parse(meta)) / 86400000) : 0;
  return {
    from: params.from, to: params.to, total_companies: total, new_companies: registered,
    configured: number(totals.configured), activated: number(totals.activated),
    active_7d: activeCount(7), active_30d: activeCount(30),
    inactive: number(totals.inactive), at_risk: number(totals.at_risk), reactivated,
    registration_activation: {
      cohort: registered,
      activated: activatedInCohort,
      rate: RATIO(activatedInCohort, registered),
      global: ratio(totals.activated, totals.total),
    },
    retention: { day7: retention(7), day30: retention(30) },
    free_to_paid: {
      conversions, history_since: meta,
      history_note: historyDays < 30 ? 'Histórico instrumentado menor de 30 días; conversión parcial.' : null,
    },
    plans, modes, registered_users: users.reduce((sum, count) => sum + count, 0),
    median_registered_users_per_company: median, users_active: null,
    users_active_note: 'No existe una fuente fiable de último acceso por usuario.',
    data_sufficiency: { enough_companies: total >= 10, enough_history_days: historyDays >= 30 },
    last_evaluation_at: get("SELECT value FROM analytics_meta WHERE key='last_evaluation_at'")?.value || null,
  };
}

export function getFunnel(params) {
  const filter = filters(params);
  const row = get(`SELECT COUNT(*) registered,
      SUM(h.configured_at IS NOT NULL) configured, SUM(h.activated_at IS NOT NULL) activated,
      SUM(h.lifecycle_stage='recurring') recurring, SUM(p.code<>'free') paid
    ${BASE} WHERE date(c.created_at, '-4 hours') BETWEEN ? AND ? ${filter.sql}`,
  params.from, params.to, ...filter.args) || {};
  const names = ['registered', 'configured', 'activated', 'recurring', 'paid'];
  const counts = names.map((name) => number(row[name]));
  return { stages: names.map((name, index) => ({
    name, count: counts[index],
    step_rate: index ? ratio(counts[index], counts[index - 1]) : (counts[0] ? 100 : 0),
    overall_rate: ratio(counts[index], counts[0]),
  })) };
}

export function getTimeseries(params) {
  const filter = filters(params);
  const grouping = params.granularity === 'day' ? "strftime('%Y-%m-%d', day)"
    : params.granularity === 'month' ? "strftime('%Y-%m', day)"
      : "date(day, '-' || ((CAST(strftime('%w', day) AS INTEGER)+6)%7) || ' days')";
  const daily = all(`SELECT ${grouping} period, SUM(d.significant_ops) operations,
      COUNT(DISTINCT CASE WHEN d.significant_ops>0 THEN d.company_id END) active
    FROM company_activity_daily d JOIN companies c ON c.id=d.company_id
    LEFT JOIN subscriptions s ON s.company_id=c.id LEFT JOIN plans p ON p.id=s.plan_id
    WHERE d.day BETWEEN ? AND ? ${filter.sql} GROUP BY period`,
  params.from, params.to, ...filter.args);
  const registrations = all(`SELECT date(c.created_at, '-4 hours') day, COUNT(*) count ${BASE}
    WHERE date(c.created_at, '-4 hours') BETWEEN ? AND ? ${filter.sql} GROUP BY day`,
  params.from, params.to, ...filter.args);
  const activationDay = `CASE WHEN length(h.first_significant_at)=10
    THEN date(h.first_significant_at) ELSE date(h.first_significant_at, '-4 hours') END`;
  const activations = all(`SELECT ${activationDay} day, COUNT(*) count ${BASE}
    WHERE ${activationDay} BETWEEN ? AND ? ${filter.sql} GROUP BY day`,
  params.from, params.to, ...filter.args);
  const values = new Map(periodsBetween(params.from, params.to, params.granularity).map((period) => [period, {
    period, registrations: 0, activations: 0, active: 0, operations: 0,
  }]));
  for (const row of daily) {
    const key = params.granularity === 'week' ? row.period : row.period;
    if (values.has(key)) Object.assign(values.get(key), { active: number(row.active), operations: number(row.operations) });
  }
  for (const row of registrations) {
    const key = periodKey(row.day, params.granularity);
    if (values.has(key)) values.get(key).registrations += number(row.count);
  }
  for (const row of activations) {
    const key = periodKey(row.day, params.granularity);
    if (values.has(key)) values.get(key).activations += number(row.count);
  }
  return [...values.values()];
}

export function getCohorts(params) {
  const filter = filters(params);
  const cohorts = all(`SELECT strftime('%Y-%m', datetime(c.created_at, '-4 hours')) cohort, COUNT(*) size ${BASE}
    WHERE date(c.created_at, '-4 hours')>=date(?, '-${params.months - 1} months')
      AND date(c.created_at, '-4 hours')<=?
      ${filter.sql} GROUP BY cohort ORDER BY cohort`, params.to, params.to, ...filter.args);
  return cohorts.map((cohort) => {
    const activity = all(`SELECT strftime('%Y-%m',d.day) month, COUNT(DISTINCT c.id) active
      FROM companies c JOIN company_activity_daily d ON d.company_id=c.id
      LEFT JOIN subscriptions s ON s.company_id=c.id LEFT JOIN plans p ON p.id=s.plan_id
      WHERE strftime('%Y-%m',datetime(c.created_at, '-4 hours'))=? AND d.significant_ops>0 ${filter.sql}
      GROUP BY month`, cohort.cohort, ...filter.args);
    const byMonth = new Map(activity.map((item) => [item.month, number(item.active)]));
    const start = new Date(`${cohort.cohort}-01T00:00:00Z`);
    const months = Array.from({ length: params.months }, (_, offset) => {
      const date = new Date(start);
      date.setUTCMonth(date.getUTCMonth() + offset);
      const active = byMonth.get(date.toISOString().slice(0, 7)) || 0;
      return { month: offset, active, rate: ratio(active, cohort.size) };
    });
    return { cohort: cohort.cohort, size: number(cohort.size), months };
  });
}

export function getModuleUsage(params) {
  const filter = filters(params);
  const activity = all(`SELECT d.company_id, d.modules_mask mask, d.significant_ops
    FROM company_activity_daily d JOIN companies c ON c.id=d.company_id
    LEFT JOIN subscriptions s ON s.company_id=c.id LEFT JOIN plans p ON p.id=s.plan_id
    WHERE d.day BETWEEN ? AND ? ${filter.sql}
    ORDER BY d.company_id`, params.from, params.to, ...filter.args);
  const masks = new Map();
  const activeCompanies = new Set();
  for (const row of activity) {
    masks.set(row.company_id, (masks.get(row.company_id) || 0) | number(row.mask));
    if (number(row.significant_ops) > 0) activeCompanies.add(row.company_id);
  }
  const active = activeCompanies.size;
  return Object.entries(MODULE_BITS).map(([key, bit]) => {
    const count = [...masks.entries()].filter(([companyId, mask]) =>
      activeCompanies.has(companyId) && (mask & bit) !== 0).length;
    return { module: MODULE_LABELS[key], companies: count, active_companies: active, rate: RATIO(count, active) };
  });
}

export function getAtRisk(params) {
  const filter = filters(params);
  const states = params.state ? [params.state] : ['follow_up', 'at_risk', 'inactive', 'prolonged_inactive'];
  const placeholders = states.map(() => '?').join(',');
  const clauses = [`h.activity_state IN (${placeholders})`];
  const args = [...states];
  if (params.min_days !== undefined && params.min_days !== '') {
    clauses.push("CAST(julianday('now')-julianday(h.last_significant_at) AS INTEGER)>=?");
    args.push(params.min_days);
  }
  if (params.trend) {
    clauses.push('h.trend=?');
    args.push(params.trend);
  }
  if (params.stage) {
    clauses.push('h.lifecycle_stage=?');
    args.push(params.stage);
  }
  const where = clauses.join(' AND ');
  const queryArgs = [...args, ...filter.args];
  const total = number(get(`SELECT COUNT(*) count ${BASE}
    WHERE ${where} ${filter.sql}`,
  ...queryArgs)?.count);
  const rows = all(`SELECT c.id, COALESCE(c.trade_name,c.name) name, p.code plan, p.name plan_name, c.ui_mode mode,
      h.lifecycle_stage, h.activity_state,
      CAST(julianday('now')-julianday(h.last_significant_at) AS INTEGER) days_without_activity,
      h.trend, h.reasons
    ${BASE} WHERE ${where} ${filter.sql}
    ORDER BY days_without_activity DESC LIMIT ? OFFSET ?`,
  ...queryArgs, params.limit, params.offset).map((row) => {
    let reason = '';
    try {
      reason = JSON.parse(row.reasons || '[]')[0]?.text || '';
    } catch {
      reason = '';
    }
    return {
      id: row.id, name: row.name, plan: row.plan, plan_name: row.plan_name, mode: row.mode,
      lifecycle_stage: row.lifecycle_stage, activity_state: row.activity_state,
      days_without_activity: row.days_without_activity, trend: row.trend, reason,
    };
  });
  return { rows, total, limit: params.limit, offset: params.offset };
}
