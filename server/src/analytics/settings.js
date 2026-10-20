import { get, run } from '../db.js';

export const DEFAULT_SETTINGS = Object.freeze({
  thresholds: Object.freeze({
    follow_up: 7,
    at_risk: 15,
    inactive: 30,
    prolonged_inactive: 60,
  }),
  cadence_factor: 2.5,
  recurring_min_active_days: 4,
  eval_frequency_hours: 24,
});

const THRESHOLD_KEYS = ['follow_up', 'at_risk', 'inactive', 'prolonged_inactive'];
const SCALAR_RANGES = {
  cadence_factor: [1, 10],
  recurring_min_active_days: [1, 31],
  eval_frequency_hours: [1, 168],
};

export class SettingsValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SettingsValidationError';
    this.status = 400;
  }
}

function hasValidThresholds(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;

  let previous = 0;
  for (const key of THRESHOLD_KEYS) {
    const threshold = Number(value[key]);
    if (!Number.isFinite(threshold) || threshold <= previous) return false;
    previous = threshold;
  }
  return true;
}

export function validateSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SettingsValidationError('La configuración debe ser un objeto.');
  }

  const validated = {
    thresholds: { ...DEFAULT_SETTINGS.thresholds },
    cadence_factor: DEFAULT_SETTINGS.cadence_factor,
    recurring_min_active_days: DEFAULT_SETTINGS.recurring_min_active_days,
    eval_frequency_hours: DEFAULT_SETTINGS.eval_frequency_hours,
  };

  if (input.thresholds !== undefined) {
    if (!hasValidThresholds(input.thresholds)) {
      throw new SettingsValidationError(
        'Los umbrales deben ser positivos y seguir el orden seguimiento < riesgo < inactividad < inactividad prolongada.',
      );
    }
    validated.thresholds = Object.fromEntries(
      THRESHOLD_KEYS.map((key) => [key, Number(input.thresholds[key])]),
    );
  }

  for (const [key, [minimum, maximum]] of Object.entries(SCALAR_RANGES)) {
    if (input[key] === undefined) continue;

    const value = Number(input[key]);
    if (!Number.isFinite(value) || value < minimum || value > maximum) {
      throw new SettingsValidationError(`${key} debe estar entre ${minimum} y ${maximum}.`);
    }
    validated[key] = value;
  }

  return validated;
}

export function getSettings() {
  const row = get(`SELECT thresholds, cadence_factor, recurring_min_active_days,
    eval_frequency_hours FROM retention_settings WHERE id=1`);
  if (!row) return structuredClone(DEFAULT_SETTINGS);

  try {
    return validateSettings({
      thresholds: JSON.parse(row.thresholds),
      cadence_factor: row.cadence_factor,
      recurring_min_active_days: row.recurring_min_active_days,
      eval_frequency_hours: row.eval_frequency_hours,
    });
  } catch {
    // Una configuración corrupta no debe impedir las evaluaciones.
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(patch, actorId) {
  const current = getSettings();
  const merged = {
    ...current,
    ...patch,
    thresholds: patch?.thresholds === undefined ? current.thresholds : patch.thresholds,
  };
  const next = validateSettings(merged);
  const changed = {};

  if (JSON.stringify(next.thresholds) !== JSON.stringify(current.thresholds)) {
    changed.thresholds = next.thresholds;
  }
  for (const key of Object.keys(SCALAR_RANGES)) {
    if (next[key] !== current[key]) changed[key] = next[key];
  }

  run(`UPDATE retention_settings SET thresholds=?, cadence_factor=?,
    recurring_min_active_days=?, eval_frequency_hours=?, updated_by=?, updated_at=? WHERE id=1`,
  JSON.stringify(next.thresholds), next.cadence_factor, next.recurring_min_active_days,
  next.eval_frequency_hours, actorId || null, new Date().toISOString());

  if (Object.keys(changed).length) {
    run(`INSERT INTO platform_audit(actor_user_id, action, target_company_id, detail)
      VALUES(?, ?, NULL, ?)`, actorId || null, 'analytics.settings_changed',
    JSON.stringify({ keys: Object.keys(changed), values: changed }));
  }

  return next;
}
