import { get, run, afterCommit } from '../db.js';
import { MODULE_BITS, businessDay } from './constants.js';

const successfulDedupes = new Set();
const DEDUPE_CACHE_LIMIT = 10_000;
function rememberDedupe(key) {
  if (!key) return;
  if (successfulDedupes.size >= DEDUPE_CACHE_LIMIT) successfulDedupes.delete(successfulDedupes.values().next().value);
  successfulDedupes.add(key);
}

export function recordMilestone(cid, type, { module = null, userId = null, dedupeKey, meta = null, occurredAt } = {}) {
  return recordActivity(cid, type, { module, userId, dedupeKey, meta, occurredAt });
}

export function recordConfiguredIfReady(cid, userId = null) {
  try {
    if (!isConfigured(cid)) return false;
    return recordActivity(cid, 'configured', { module: 'settings', userId, dedupeKey: 'milestone:configured' });
  } catch { console.warn('[analytics] configuration check failed'); return false; }
}

export function isConfigured(cid) {
  const company = get('SELECT rnc FROM companies WHERE id=?', cid);
  if (!String(company?.rnc || '').trim()) return false;
  const product = get('SELECT 1 FROM items WHERE company_id=? LIMIT 1', cid);
  const customer = get(`SELECT 1 FROM contacts c WHERE c.company_id=? AND c.is_client=1
    AND c.system_key IS NULL AND c.name<>'Consumidor final'
    AND NOT EXISTS (SELECT 1 FROM pos_registers r WHERE r.company_id=c.company_id AND r.default_contact_id=c.id)
    LIMIT 1`, cid);
  return Boolean(product || customer);
}

export function recordActivity(cid, type, { module = null, userId = null, dedupeKey = null, meta = null, occurredAt = new Date().toISOString() } = {}) {
  try {
    if (!Number.isSafeInteger(Number(cid)) || !type) return false;
    const cacheKey = dedupeKey == null ? null : `${Number(cid)}:${String(dedupeKey)}`;
    if (cacheKey && successfulDedupes.has(cacheKey)) return true;
    let safeMeta = null;
    if (meta != null) {
      const parsed = typeof meta === 'string' ? JSON.parse(meta) : meta;
      const text = JSON.stringify(parsed);
      if (Buffer.byteLength(text, 'utf8') > 500) return false;
      safeMeta = text;
    }
    run(`INSERT INTO activity_events(company_id,event_type,module,user_id,occurred_at,dedupe_key,meta)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(company_id,dedupe_key) DO NOTHING`, Number(cid), String(type).slice(0,80), module, userId, occurredAt, dedupeKey, safeMeta);
    if (cacheKey) afterCommit(() => rememberDedupe(cacheKey));
    return true;
  } catch (error) {
    console.warn('[analytics] recordActivity failed');
    return false;
  }
}

export function touchActivity(cid, module, { significant = false, countOp = true, at = new Date().toISOString() } = {}) {
  try {
    const day = businessDay(at);
    if (!day) return false;
    const bit = MODULE_BITS[module] || 0;
    const op = countOp ? 1 : 0;
    run(`INSERT INTO company_activity_daily(company_id,day,ops_count,significant_ops,modules_mask) VALUES(?,?,?,?,?)
      ON CONFLICT(company_id,day) DO UPDATE SET ops_count=ops_count+excluded.ops_count,significant_ops=significant_ops+excluded.significant_ops,modules_mask=modules_mask | excluded.modules_mask`, Number(cid), day, op, countOp && significant ? 1 : 0, bit);
    return true;
  } catch {
    console.warn('[analytics] touchActivity failed');
    return false;
  }
}
