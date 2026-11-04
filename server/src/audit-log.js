import { createHash } from 'node:crypto';
import { all, db, get, inTransaction, run } from './db.js';

export const SENSITIVE_AUDIT_KEYS = Object.freeze([
  'password', 'password_hash', 'pass', 'smtp_password', 'mail_settings.pass',
  'token', 'token_hash', 'secret', 'secret_enc', 'two_factor', 'totp', 'recovery',
  'cert_p12', 'certificate_p12', 'p12', 'certificate_password', 'cert_password', 'encryption_key', 'encryption_secret',
]);
const sensitive = new Set(SENSITIVE_AUDIT_KEYS.map((key) => key.toLowerCase()));
const MAX_JSON_BYTES = 32 * 1024;

export function canonical(value) {
  if (value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
export function redact(value, parent = '') {
  if (Array.isArray(value)) return value.map((item) => redact(item, parent));
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    const normalized = key.toLowerCase().replaceAll('-', '_');
    const path = parent ? `${parent}.${normalized}` : normalized;
    if (sensitive.has(normalized) || sensitive.has(path) || /(^|_)(password|passwd|token|secret|private_key|cert_p12|totp|recovery)(_|$)/i.test(normalized)) continue;
    out[key] = redact(item, path);
  }
  return out;
}
function storedJson(value) {
  if (value === undefined) return null;
  const json = canonical(redact(value));
  const bytes = Buffer.byteLength(json, 'utf8');
  return bytes > MAX_JSON_BYTES ? canonical({ _truncated: true, bytes }) : json;
}
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** Must be called while db.tx() is active so the record commits or rolls back with its change. */
export function auditLog(companyId, { userId = null, ip = null, action, entity, entityId = null, before, after }) {
  if (!inTransaction()) throw new Error('auditLog debe ejecutarse dentro de tx(); no se escribirá fuera de la transacción.');
  if (!Number.isInteger(Number(companyId)) || !action || !entity) throw new TypeError('auditLog requiere companyId, action y entity válidos.');
  const at = new Date().toISOString();
  const before_json = storedJson(before);
  const after_json = storedJson(after);
  const prev_hash = get('SELECT hash FROM audit_log WHERE company_id=? ORDER BY id DESC LIMIT 1', companyId)?.hash || 'GENESIS';
  const payload = { company_id: Number(companyId), at, user_id: userId, ip, action, entity, entity_id: entityId, before_json, after_json };
  const hash = sha256(`${prev_hash}|${canonical(payload)}`);
  const row = run(`INSERT INTO audit_log(company_id,at,user_id,ip,action,entity,entity_id,before_json,after_json,prev_hash,hash)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`, payload.company_id, at, userId, ip, action, entity, entityId, before_json, after_json, prev_hash, hash);
  return Number(row.lastInsertRowid);
}

function digestRow(row) {
  const payload = { company_id: row.company_id, at: row.at, user_id: row.user_id, ip: row.ip,
    action: row.action, entity: row.entity, entity_id: row.entity_id,
    before_json: row.before_json, after_json: row.after_json };
  return sha256(`${row.prev_hash}|${canonical(payload)}`);
}

/** Verifies records in bounded batches; deletion, reordering and content changes break the chain. */
export function verifyAuditChain(companyId = null, { batchSize = 500 } = {}) {
  const companies = companyId == null
    ? all('SELECT DISTINCT company_id FROM audit_log ORDER BY company_id').map((row) => row.company_id)
    : [Number(companyId)];
  const broken = [];
  let rows = 0;
  for (const cid of companies) {
    let cursor = 0;
    let expectedPrev = 'GENESIS';
    while (true) {
      const batch = all(`SELECT * FROM audit_log WHERE company_id=? AND id>? ORDER BY id LIMIT ?`, cid, cursor, batchSize);
      if (!batch.length) break;
      for (const row of batch) {
        rows += 1;
        const reasons = [];
        if (row.prev_hash !== expectedPrev) reasons.push('prev_hash no coincide; posible fila borrada, hueco u orden roto');
        if (digestRow(row) !== row.hash) reasons.push('hash no coincide con el contenido de la fila');
        if (reasons.length) broken.push({ company_id: cid, id: row.id, reason: reasons.join('; ') });
        expectedPrev = row.hash;
        cursor = row.id;
      }
    }
  }
  return { ok: broken.length === 0, companies: companies.length, rows, broken };
}

export function latestAuditHashes() {
  if (!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='audit_log'")) return {};
  return Object.fromEntries(all(`SELECT a.company_id,a.hash FROM audit_log a
    JOIN (SELECT company_id,MAX(id) AS id FROM audit_log GROUP BY company_id) latest ON latest.company_id=a.company_id AND latest.id=a.id
    ORDER BY a.company_id`).map(({ company_id, hash }) => [String(company_id), hash]));
}
