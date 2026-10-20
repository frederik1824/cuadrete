import { all } from '../db.js';
import { MODULE_BITS, MODULE_LABELS } from './constants.js';
import { getSettings } from './settings.js';

export function buildDailySeries(companyId, today) {
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 89);
  const from = start.toISOString().slice(0, 10);
  const rows = all(`SELECT day, significant_ops FROM company_activity_daily
    WHERE company_id=? AND day BETWEEN ? AND ? ORDER BY day`, companyId, from, today);
  const counts = new Map(rows.map((row) => [row.day, Number(row.significant_ops || 0)]));
  return Array.from({ length: 90 }, (_, index) => {
    const dayDate = new Date(`${from}T00:00:00Z`);
    dayDate.setUTCDate(dayDate.getUTCDate() + index);
    const day = dayDate.toISOString().slice(0, 10);
    return { day, count: counts.get(day) || 0 };
  });
}

export function buildModuleUsage(companyId, today) {
  const rows = all(`SELECT modules_mask FROM company_activity_daily
    WHERE company_id=? AND day>=date(?,'-29 days') AND day<=?`, companyId, today, today);
  const counts = Object.fromEntries(Object.keys(MODULE_BITS).map((key) => [key, 0]));
  for (const row of rows) {
    for (const [key, bit] of Object.entries(MODULE_BITS)) {
      if ((Number(row.modules_mask) & bit) !== 0) counts[key] += 1;
    }
  }
  const modules = Object.entries(MODULE_BITS).map(([key]) => ({
    module: MODULE_LABELS[key], count: counts[key], rate: Math.round(counts[key] * 100 / 30),
  }));
  return { modules, neverUsed: modules.filter((item) => item.count === 0).map((item) => item.module) };
}

export function readHealthReasons(value) {
  try { return JSON.parse(value || '[]'); } catch { return []; }
}

export function appliedThresholdDays(state, medianGapDays, reasons) {
  const reasonThreshold = reasons.find((item) => item.data?.effective_threshold_days != null)
    ?.data.effective_threshold_days;
  if (reasonThreshold != null) return reasonThreshold;
  const thresholdKey = ({
    new: 'follow_up', active: 'follow_up', follow_up: 'follow_up', at_risk: 'at_risk',
    inactive: 'inactive', prolonged_inactive: 'prolonged_inactive',
  })[state] || 'follow_up';
  const settings = getSettings();
  const fixedThreshold = settings.thresholds[thresholdKey];
  return medianGapDays == null
    ? fixedThreshold : Math.max(fixedThreshold, settings.cadence_factor * medianGapDays);
}
