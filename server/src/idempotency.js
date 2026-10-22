import crypto from 'node:crypto';
import { db } from './db.js';

const KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
let lastCleanup = 0;

export function cleanupIdempotencyKeys(now = Date.now(), force = false) {
  if (!force && now - lastCleanup < 60 * 60 * 1000) return;
  try {
    db.prepare("DELETE FROM idempotency_keys WHERE created_at < datetime('now','-48 hours')").run();
    lastCleanup = now;
  } catch { /* La limpieza es oportunista y no bloquea la solicitud. */ }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

function hashRequest(req) {
  return crypto.createHash('sha256').update(JSON.stringify(canonical({
    method: req.method,
    route: `${req.baseUrl || ''}${req.path}`,
    body: req.body ?? {},
  }))).digest('hex');
}

/** Idempotencia para creaciones financieras; debe montarse después de auth/permisos. */
export function idempotent() {
  return (req, res, next) => {
    const key = req.get('Idempotency-Key');
    if (key == null) return next();
    if (!KEY_PATTERN.test(key)) return res.status(400).json({ error: 'La llave de idempotencia debe tener entre 16 y 128 caracteres y usar solo letras, números, guion o guion bajo.' });

    cleanupIdempotencyKeys();

    const companyId = req.cid;
    const route = `${req.baseUrl || ''}${req.path}`;
    const requestHash = hashRequest(req);
    const existing = db.prepare('SELECT * FROM idempotency_keys WHERE company_id=? AND key=?').get(companyId, key);
    if (existing && existing.status === 'pending' && Date.now() - Date.parse(`${existing.created_at.replace(' ', 'T')}Z`) > 10 * 60 * 1000) {
      db.prepare("DELETE FROM idempotency_keys WHERE id=? AND status='pending'").run(existing.id);
    } else if (existing) {
      if (existing.route !== route || existing.request_hash !== requestHash)
        return res.status(409).json({ error: 'La llave de idempotencia ya se usó con otra solicitud.' });
      if (existing.status === 'pending') return res.status(409).json({ error: 'Solicitud en proceso; reintenta en unos segundos.' });
      res.setHeader('Idempotent-Replay', 'true');
      res.status(existing.response_status);
      return res.type('application/json').send(existing.response_body);
    }

    try {
      db.prepare(`INSERT INTO idempotency_keys(company_id,key,route,request_hash,status)
        VALUES(?,?,?,?,'pending')`).run(companyId, key, route, requestHash);
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'Solicitud en proceso; reintenta en unos segundos.' });
      return next(error);
    }

    const rowId = db.prepare('SELECT id FROM idempotency_keys WHERE company_id=? AND key=?').get(companyId, key).id;
    const originalJson = res.json.bind(res);
    let responseBody;
    res.json = (body) => {
      responseBody = JSON.stringify(body);
      return originalJson(body);
    };
    res.once('finish', () => {
      try {
        if (res.statusCode >= 200 && res.statusCode < 300 && responseBody !== undefined) {
          db.prepare("UPDATE idempotency_keys SET status='done', response_status=?, response_body=? WHERE id=? AND company_id=?")
            .run(res.statusCode, responseBody, rowId, companyId);
        } else {
          db.prepare('DELETE FROM idempotency_keys WHERE id=? AND company_id=?').run(rowId, companyId);
        }
      } catch { /* No afecta la respuesta que ya fue enviada. */ }
    });
    next();
  };
}
