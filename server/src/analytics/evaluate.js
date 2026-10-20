import { collectResourcesIfDue } from './resources.js';
import { all, get, run, tx } from '../db.js';
import { businessDay } from './constants.js';
import { isConfigured, recordActivity } from './events.js';
import { getSettings } from './settings.js';
import { isInternalCompany } from './internal-companies.js';

const LIFECYCLE_STAGES = ['registered', 'configured', 'activated', 'recurring'];
const DAY_MS = 24 * 60 * 60 * 1000;
const CADENCE_WINDOW_DAYS = 365;
const RECENT_ACTIVITY_WINDOW_DAYS = 30;
const DECLINE_PREVIOUS_WINDOW_START_DAYS = 30;
const DECLINE_PREVIOUS_WINDOW_END_DAYS = 60;
const TREND_WINDOW_DAYS = 14;
const CALENDAR_MONTHS_FOR_RECURRING = 4;

function daysBetween(earlierDay, laterDay) {
  const earlier = Date.parse(`${earlierDay}T00:00:00Z`);
  const later = Date.parse(`${laterDay}T00:00:00Z`);
  return Math.max(0, Math.floor((later - earlier) / DAY_MS));
}


function plural(value, singular, pluralForm) {
  return Number(value) === 1 ? singular : pluralForm;
}

function median(values) {
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  if (ordered.length % 2) return ordered[middle];
  return (ordered[middle - 1] + ordered[middle]) / 2;
}

function readConfiguredAt(companyId) {
  const event = get(`SELECT occurred_at FROM activity_events
    WHERE company_id=? AND event_type='configured' ORDER BY occurred_at LIMIT 1`, companyId);
  if (event?.occurred_at) return event.occurred_at;

  // En empresas antiguas, el primer registro propio aproxima la fecha de configuración.
  const evidence = all(`SELECT created_at at FROM items
      WHERE company_id=? AND created_at IS NOT NULL
    UNION ALL
    SELECT c.created_at at FROM contacts c
      WHERE c.company_id=? AND c.is_client=1 AND c.system_key IS NULL
        AND c.name<>'Consumidor final' AND c.created_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM pos_registers r
          WHERE r.company_id=c.company_id AND r.default_contact_id=c.id
        )
    ORDER BY at LIMIT 1`, companyId, companyId);
  return evidence[0]?.at || null;
}

function computeCadence(activeDays, today, settings) {
  const cadenceDays = activeDays.filter(
    (day) => daysBetween(day, today) <= CADENCE_WINDOW_DAYS,
  );
  if (cadenceDays.length < 3) {
    return {
      medianGapDays: null,
      effectiveThreshold: (key) => settings.thresholds[key],
      cadenceDaysCount: cadenceDays.length,
    };
  }

  const gaps = [];
  for (let index = 1; index < cadenceDays.length; index += 1) {
    gaps.push(daysBetween(cadenceDays[index - 1], cadenceDays[index]));
  }
  const medianGapDays = median(gaps);

  return {
    medianGapDays,
    cadenceDaysCount: cadenceDays.length,
    effectiveThreshold: (key) => Math.max(
      settings.thresholds[key],
      settings.cadence_factor * medianGapDays,
    ),
  };
}

function activeDaysInWindow(activeDays, today, windowDays, minimumAge = 0) {
  return activeDays.filter((day) => {
    const age = daysBetween(day, today);
    return age >= minimumAge && age < windowDays;
  });
}

function recentCalendarMonths(today) {
  return Array.from({ length: CALENDAR_MONTHS_FOR_RECURRING }, (_, offset) => {
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - offset);
    return date.toISOString().slice(0, 7);
  });
}

function computeLifecycle({ currentStage, configured, firstSignificantDay, activeDays, today, settings }) {
  let stage = configured ? 'configured' : 'registered';
  if (firstSignificantDay) stage = 'activated';

  const activeLast30Days = activeDaysInWindow(activeDays, today, RECENT_ACTIVITY_WINDOW_DAYS);
  const activeMonths = new Set(
    activeDays
      .filter((day) => daysBetween(day, today) < 120)
      .map((day) => day.slice(0, 7)),
  );
  const stableMonthlyCadence = recentCalendarMonths(today)
    .filter((month) => activeMonths.has(month)).length >= 3;

  if (firstSignificantDay && (
    activeLast30Days.length >= settings.recurring_min_active_days || stableMonthlyCadence
  )) {
    stage = 'recurring';
  }

  // El ciclo de vida refleja el avance histórico y nunca retrocede.
  const currentIndex = LIFECYCLE_STAGES.indexOf(stage);
  const previousIndex = LIFECYCLE_STAGES.indexOf(currentStage || 'registered');
  return previousIndex > currentIndex ? currentStage : stage;
}

function formatElapsed(days) {
  if (days === 0) return 'hoy';
  return `hace ${days} ${plural(days, 'día', 'días')}`;
}

function classifyActivity({ daysSinceActivity, hasActivity, cadence }) {
  if (!hasActivity) {
    if (daysSinceActivity >= cadence.effectiveThreshold('prolonged_inactive')) return 'prolonged_inactive';
    if (daysSinceActivity >= cadence.effectiveThreshold('inactive')) return 'inactive';
    if (daysSinceActivity >= cadence.effectiveThreshold('at_risk')) return 'at_risk';
    if (daysSinceActivity >= cadence.effectiveThreshold('follow_up')) return 'follow_up';
    return 'new';
  }

  if (daysSinceActivity >= cadence.effectiveThreshold('prolonged_inactive')) return 'prolonged_inactive';
  if (daysSinceActivity >= cadence.effectiveThreshold('inactive')) return 'inactive';
  if (daysSinceActivity >= cadence.effectiveThreshold('at_risk')) return 'at_risk';
  if (daysSinceActivity >= cadence.effectiveThreshold('follow_up')) return 'follow_up';
  return 'active';
}

function buildReasons({
  hasActivity,
  configured,
  daysSinceActivity,
  cadence,
  state,
  settings,
}) {
  const reasons = [];
  const informationalReasons = [];

  if (!hasActivity) {
    const startingPoint = configured ? 'su configuración' : 'se registró';
    const elapsed = daysSinceActivity === 0
      ? (configured ? 'completó su configuración hoy' : 'se registró hoy')
      : `lleva ${daysSinceActivity} ${plural(daysSinceActivity, 'día', 'días')} `
        + `desde que ${configured ? 'completó su configuración' : startingPoint}`;
    reasons.push({
      code: 'no_significant_activity',
      text: `Aún no ha registrado una operación; ${elapsed}.`,
      data: { days: daysSinceActivity },
    });
    return reasons;
  }

  if (cadence.medianGapDays === null) {
    informationalReasons.push({
      code: 'fixed_thresholds',
      text: `Hay menos de 3 ${plural(3, 'día activo', 'días activos')} en el último año; se aplican solo los umbrales fijos.`,
      data: { activeDays: cadence.cadenceDaysCount },
    });
  }

  if (state === 'active') {
    const operationText = daysSinceActivity === 0
      ? 'Operó hoy'
      : `Última operación ${formatElapsed(daysSinceActivity)}`;
    const habitualDays = cadence.medianGapDays ?? settings.thresholds.follow_up;
    const detail = cadence.medianGapDays === null
      ? 'dentro del seguimiento esperado'
      : `dentro de su cadencia habitual de ${habitualDays} ${plural(habitualDays, 'día', 'días')}`;
    reasons.push({
      code: 'days_since_activity',
      text: `${operationText} (${detail}).`,
      data: { days: daysSinceActivity, median_gap_days: cadence.medianGapDays },
    });
    return [...reasons, ...informationalReasons];
  }

  const configuredThreshold = state === 'prolonged_inactive'
    ? 'prolonged_inactive'
    : state === 'inactive'
      ? 'inactive'
      : state === 'at_risk'
        ? 'at_risk'
        : 'follow_up';
  const threshold = cadence.effectiveThreshold(configuredThreshold);
  const cadenceDetail = cadence.medianGapDays === null
    ? ''
    : `; su cadencia habitual es cada ${cadence.medianGapDays} ${plural(cadence.medianGapDays, 'día', 'días')} `
      + `(umbral aplicado: ${threshold} ${plural(threshold, 'día', 'días')})`;
  reasons.push({
    code: 'days_since_activity',
    text: `Sin operaciones desde ${formatElapsed(daysSinceActivity)}${cadenceDetail}.`,
    data: {
      days: daysSinceActivity,
      median_gap_days: cadence.medianGapDays,
      effective_threshold_days: threshold,
    },
  });
  return [...reasons, ...informationalReasons];
}

function computeTrend(rows, today) {
  const recentStart = activeDaysInWindow(
    rows.map((row) => row.day), today, TREND_WINDOW_DAYS,
  );
  const previousStart = activeDaysInWindow(
    rows.map((row) => row.day), today, TREND_WINDOW_DAYS * 2, TREND_WINDOW_DAYS,
  );
  const currentOperations = rows
    .filter((row) => recentStart.includes(row.day))
    .reduce((total, row) => total + Number(row.significant_ops), 0);
  const previousOperations = rows
    .filter((row) => previousStart.includes(row.day))
    .reduce((total, row) => total + Number(row.significant_ops), 0);

  if (!currentOperations && !previousOperations) return 'insufficient_data';
  const ratio = previousOperations ? currentOperations / previousOperations : Infinity;
  if (ratio > 1.3) return 'up';
  if (ratio < 0.7) return 'down';
  return 'stable';
}

function applyActivityDecline({ state, lifecycle, activeDays, today, reasons }) {
  const recentDays = activeDaysInWindow(activeDays, today, RECENT_ACTIVITY_WINDOW_DAYS).length;
  const previousDays = activeDaysInWindow(
    activeDays,
    today,
    DECLINE_PREVIOUS_WINDOW_END_DAYS,
    DECLINE_PREVIOUS_WINDOW_START_DAYS,
  ).length;

  if (lifecycle !== 'recurring' || recentDays === 0 || previousDays === 0 || recentDays > previousDays * 0.5) {
    return state;
  }

  reasons.push({
    code: 'activity_decline',
    text: `Los días activos bajaron de ${previousDays} a ${recentDays} frente a los ${DECLINE_PREVIOUS_WINDOW_END_DAYS - DECLINE_PREVIOUS_WINDOW_START_DAYS} ${plural(DECLINE_PREVIOUS_WINDOW_END_DAYS - DECLINE_PREVIOUS_WINDOW_START_DAYS, 'día anterior', 'días anteriores')}.`,
    data: { previous_30: previousDays, current_30: recentDays },
  });
  const activityReason = reasons.find((reason) => reason.code === 'days_since_activity');
  if (activityReason && activityReason.data.median_gap_days !== null) {
    const days = activityReason.data.days;
    const gap = activityReason.data.median_gap_days;
    activityReason.text = `Última operación ${formatElapsed(days)}; su cadencia habitual es cada ${gap} ${plural(gap, 'día', 'días')}.`;
  }
  reasons.sort((left, right) => {
    if (left.code === 'activity_decline') return -1;
    if (right.code === 'activity_decline') return 1;
    if (left.code === 'days_since_activity') return -1;
    if (right.code === 'days_since_activity') return 1;
    return 0;
  });
  return 'at_risk';
}

function upsertHealth({ company, lifecycle, state, configuredAt, firstDay, lastDay, activeDays30, cadence, trend, now, reasons }) {
  run(`INSERT INTO company_health(
      company_id, lifecycle_stage, activity_state, registered_at, configured_at,
      activated_at, first_significant_at, last_significant_at, last_user_login_at,
      active_days_30, median_gap_days, trend, computed_at, reasons
    ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET
      lifecycle_stage=excluded.lifecycle_stage,
      activity_state=excluded.activity_state,
      registered_at=excluded.registered_at,
      configured_at=excluded.configured_at,
      activated_at=excluded.activated_at,
      first_significant_at=excluded.first_significant_at,
      last_significant_at=excluded.last_significant_at,
      active_days_30=excluded.active_days_30,
      median_gap_days=excluded.median_gap_days,
      trend=excluded.trend,
      computed_at=excluded.computed_at,
      reasons=excluded.reasons`,
  company.id, lifecycle, state, company.created_at, configuredAt, firstDay,
  firstDay, lastDay, activeDays30, cadence.medianGapDays, trend,
  now.toISOString(), JSON.stringify(reasons));
}

function saveStateEvents({ companyId, previousState, previousLastDay, state, lastDay, today, now }) {
  if (previousState && previousState !== state) {
    recordActivity(companyId, 'state_changed', {
      dedupeKey: `state:${state}:${today}`,
      occurredAt: now.toISOString(),
      meta: { from: previousState, to: state },
    });
  }

  if (['inactive', 'prolonged_inactive'].includes(previousState)
    && lastDay && previousLastDay && lastDay > previousLastDay) {
    recordActivity(companyId, 'reactivated', {
      dedupeKey: `reactivated:${lastDay}`,
      occurredAt: now.toISOString(),
      meta: { gap_days: daysBetween(previousLastDay, lastDay) },
    });
  }
}

export function evaluateCompany(companyId, { now = new Date(), settings } = {}) {
  const company = get('SELECT id, created_at FROM companies WHERE id=?', companyId);
  if (!company || isInternalCompany(companyId)) return { skipped: true };

  const evaluationSettings = settings || getSettings();
  const today = businessDay(now);
  const rows = all(`SELECT day, significant_ops FROM company_activity_daily
    WHERE company_id=? AND day<=? ORDER BY day`, companyId, today);
  const activeDays = rows
    .filter((row) => Number(row.significant_ops) > 0)
    .map((row) => row.day);
  const firstDay = activeDays[0] || null;
  const lastDay = activeDays.at(-1) || null;
  const configured = isConfigured(companyId);
  const configuredAt = readConfiguredAt(companyId);
  const health = get('SELECT * FROM company_health WHERE company_id=?', companyId);
  const cadence = computeCadence(activeDays, today, evaluationSettings);
  const lifecycle = computeLifecycle({
    currentStage: health?.lifecycle_stage,
    configured,
    firstSignificantDay: firstDay,
    activeDays,
    today,
    settings: evaluationSettings,
  });
  const sinceDay = lastDay || businessDay(configuredAt || company.created_at);
  const daysSinceActivity = sinceDay ? daysBetween(sinceDay, today) : 0;
  const hasActivity = Boolean(lastDay);
  let state = classifyActivity({
    daysSinceActivity,
    hasActivity,
    cadence,
  });
  const reasons = buildReasons({
    hasActivity,
    configured,
    daysSinceActivity,
    cadence,
    state,
    settings: evaluationSettings,
  });
  state = applyActivityDecline({ state, lifecycle, activeDays, today, reasons });

  const activeDays30 = activeDaysInWindow(activeDays, today, RECENT_ACTIVITY_WINDOW_DAYS).length;
  const trend = computeTrend(rows, today);
  const previousLastDay = health?.last_significant_at
    ? businessDay(health.last_significant_at)
    : null;

  tx(() => {
    upsertHealth({
      company,
      lifecycle,
      state,
      configuredAt,
      firstDay,
      lastDay,
      activeDays30,
      cadence,
      trend,
      now,
      reasons,
    });
    saveStateEvents({
      companyId,
      previousState: health?.activity_state,
      previousLastDay,
      state,
      lastDay,
      today,
      now,
    });
  });

  return {
    skipped: false,
    company_id: Number(companyId),
    lifecycle_stage: lifecycle,
    activity_state: state,
  };
}

function readMeta(key) {
  return get('SELECT value FROM analytics_meta WHERE key=?', key)?.value || null;
}

function writeMeta(key, value) {
  run(`INSERT INTO analytics_meta(company_id, key, value) VALUES(NULL, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, String(value));
}

export function runEvaluation({
  budgetMs = 30000,
  batchSize = 100,
  maxCompanies = Number.POSITIVE_INFINITY,
  now = new Date(),
  settings,
} = {}) {
  const startedAt = Date.now();
  const batchLimit = Math.max(1, Math.min(500, Math.floor(batchSize) || 1));
  const companyLimit = Number.isFinite(maxCompanies)
    ? Math.max(0, Math.floor(maxCompanies))
    : Number.POSITIVE_INFINITY;
  let cursor = Number(readMeta('evaluation_cursor') || 0);
  let processedCompanies = 0;
  let evaluated = 0;
  let skipped = 0;
  let complete = false;

  while (Date.now() - startedAt < budgetMs && processedCompanies < companyLimit) {
    const remainingLimit = Math.min(batchLimit, companyLimit - processedCompanies);
    const companies = all(`SELECT id FROM companies WHERE id>? ORDER BY id LIMIT ?`,
      cursor, remainingLimit);
    if (!companies.length) {
      complete = true;
      cursor = 0;
      break;
    }

    let processedBatch = 0;
    for (const company of companies) {
      if (Date.now() - startedAt >= budgetMs) break;

      try {
        const result = evaluateCompany(company.id, { now, settings });
        if (result.skipped) skipped += 1;
        else evaluated += 1;
      } catch {
        skipped += 1;
        console.warn('[analytics] company evaluation failed');
      }
      cursor = Number(company.id);
      processedCompanies += 1;
      processedBatch += 1;
    }

    writeMeta('evaluation_cursor', cursor);
    if (processedBatch < companies.length) break;

    if (processedCompanies >= companyLimit) {
      const hasMore = Boolean(get('SELECT 1 FROM companies WHERE id>? LIMIT 1', cursor));
      complete = !hasMore;
      if (complete) {
        cursor = 0;
        writeMeta('evaluation_cursor', cursor);
      }
      break;
    }

    if (companies.length < remainingLimit) {
      complete = true;
      cursor = 0;
      writeMeta('evaluation_cursor', cursor);
      break;
    }
  }

  if (complete) {
    writeMeta('last_evaluation_at', now.toISOString());
    writeMeta('last_evaluation_count', evaluated);
    writeMeta('last_evaluation_duration_ms', Date.now() - startedAt);
  }

  return { evaluated, skipped, durationMs: Date.now() - startedAt, complete };
}

export function startAnalyticsScheduler() {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return null;

  const tick = () => {
    try {
      const settings = getSettings();
      const lastEvaluation = readMeta('last_evaluation_at');
      const isDue = !lastEvaluation
        || Date.now() - Date.parse(lastEvaluation) >= settings.eval_frequency_hours * 60 * 60 * 1000;
      if (isDue) runEvaluation({});
      collectResourcesIfDue();
    } catch {
      console.warn('[analytics] scheduler tick failed');
    }
  };

  tick();
  return setInterval(tick, 60 * 60 * 1000).unref();
}
