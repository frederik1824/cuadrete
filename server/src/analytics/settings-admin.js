import { get, run, tx } from '../db.js';
import { HttpError } from '../lib.js';
import { cleanText } from './retention.js';
import { getSettings, saveSettings } from './settings.js';

// Ajustes que el superadministrador puede cambiar desde el portal. Los interruptores de envío automático y
// de revisión de suspensión existen pero NO están disponibles: esta versión nunca envía mensajes ni
// restringe cuentas por sí sola.
const CONTACT_LIMIT_RANGE = [1, 10];
const STORAGE_POLICY_MAX = 500;
const LOCKED_FLAGS = ['auto_send_enabled', 'suspension_review_enabled'];

export function readAdminSettings() {
  const row = get(`SELECT max_contacts_per_90_days, storage_policy, updated_by, updated_at
    FROM retention_settings WHERE id=1`);
  return {
    ...getSettings(),
    max_contacts_per_90_days: row?.max_contacts_per_90_days ?? 2,
    storage_policy: row?.storage_policy || '',
    auto_send_enabled: false,
    suspension_review_enabled: false,
    updated_at: row?.updated_at || null,
  };
}

function rejectLockedFlags(patch) {
  for (const flag of LOCKED_FLAGS) {
    if (patch[flag] !== undefined && patch[flag] !== false && patch[flag] !== 0) {
      throw new HttpError(400,
        'El envío automático y la suspensión automática no están disponibles en esta versión.');
    }
  }
}

function validateExtras(patch) {
  const extras = {};
  if (patch.max_contacts_per_90_days !== undefined) {
    const value = Number(patch.max_contacts_per_90_days);
    const [min, max] = CONTACT_LIMIT_RANGE;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new HttpError(400, `El máximo de contactos debe ser un número entero entre ${min} y ${max}.`);
    }
    extras.max_contacts_per_90_days = value;
  }
  if (patch.storage_policy !== undefined) {
    extras.storage_policy = cleanText(patch.storage_policy, STORAGE_POLICY_MAX, 'La política de almacenamiento');
  }
  return extras;
}

export function saveAdminSettings(patch, actorId) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new HttpError(400, 'La configuración debe ser un objeto.');
  }
  rejectLockedFlags(patch);
  const extras = validateExtras(patch);
  const before = readAdminSettings();
  tx(() => {
    saveSettings(patch, actorId);
    const keys = Object.keys(extras).filter((key) => extras[key] !== before[key]);
    if (!keys.length) return;
    const sets = keys.map((key) => `${key}=?`).join(', ');
    run(`UPDATE retention_settings SET ${sets}, updated_by=?, updated_at=? WHERE id=1`,
      ...keys.map((key) => extras[key]), actorId || null, new Date().toISOString());
    run(`INSERT INTO platform_audit(actor_user_id, action, target_company_id, detail) VALUES(?, ?, NULL, ?)`,
      actorId || null, 'analytics.settings_changed',
      JSON.stringify({ keys, values: Object.fromEntries(keys.map((key) => [key, extras[key]])) }));
  });
  return readAdminSettings();
}
