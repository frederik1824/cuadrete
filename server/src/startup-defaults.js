import crypto from 'node:crypto';
import { SYSTEM_PROFILES } from './profile-defaults.js';

// Súbela cuando cambien los datos que ensureDefaults/ensureLedger o sus ayudantes siembran.
export const DEFAULTS_REVISION = 2;
export const DEFAULTS_FINGERPRINT_KEY = 'defaults_fingerprint';

export function defaultsFingerprint({ revision = DEFAULTS_REVISION, profiles = SYSTEM_PROFILES, ensureDefaults, ensureLedger, seedData = null }) {
  return crypto.createHash('sha256').update([
    String(revision), JSON.stringify(profiles), JSON.stringify(seedData), ensureDefaults.toString(), ensureLedger.toString(),
  ].join('\n')).digest('hex');
}

export function ensureDefaultCompanies(db) {
  const missingProfiles = db.prepare(`SELECT c.id FROM companies c WHERE NOT EXISTS (
    SELECT 1 FROM role_profiles p WHERE p.company_id=c.id AND p.is_system=1
  )`).all();
  const missingAccounts = db.prepare(`SELECT c.id FROM companies c WHERE NOT EXISTS (
    SELECT 1 FROM accounts a WHERE a.company_id=c.id
  )`).all();
  const missingWarehouses = db.prepare(`SELECT c.id FROM companies c WHERE NOT EXISTS (
    SELECT 1 FROM warehouses w WHERE w.company_id=c.id AND w.is_default=1
  )`).all();
  return [...new Set([...missingProfiles, ...missingAccounts, ...missingWarehouses].map(({ id }) => id))];
}

export function runDefaultBootstrap({ db, allCompanies, ensureDefaults, ensureLedger, tx, fingerprint }) {
  const saved = db.prepare('SELECT value FROM app_state WHERE key=?').get(DEFAULTS_FINGERPRINT_KEY)?.value;
  const missing = ensureDefaultCompanies(db);
  if (saved === fingerprint && missing.length === 0) return { full: false, repaired: 0 };
  const ids = saved === fingerprint ? missing : allCompanies();
  for (const id of ids) tx(() => { ensureDefaults(id); ensureLedger(id); });
  // Persist only after every tenant completed. Failed work is retried next process start.
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO app_state(key,value) VALUES(?,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')`)
      .run(DEFAULTS_FINGERPRINT_KEY, fingerprint);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
  return { full: saved !== fingerprint, repaired: saved === fingerprint ? ids.length : 0 };
}
