import { NOT_OPENING } from './lib/opening.js';
import { Router } from 'express';
import { all, get, insert, run, tx } from './db.js';
import { h, HttpError } from './lib.js';
import { audit, requirePlatformAdmin } from './routes/auth.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const submitHits = new Map();

export function reviewEligibility(user, now = new Date()) {
  if (!user || Number(user.active) !== 1 || user.role !== 'admin') {
    return { eligible: false, reason: 'admin' };
  }

  const company = get('SELECT created_at FROM companies WHERE id=?', user.company_id);
  if (!company) return { eligible: false, reason: 'company' };
  if (hostsPlatformAdmin(user.company_id)) return { eligible: false, reason: 'internal' };

  const createdAt = company.created_at ? parseDate(company.created_at) : null;
  if (!createdAt || now.getTime() - createdAt.getTime() < 7 * DAY_MS) {
    return { eligible: false, reason: 'age' };
  }
  if (get('SELECT 1 FROM reviews WHERE user_id=?', user.id)) {
    return { eligible: false, reason: 'reviewed' };
  }

  const prompt = get('SELECT state, until FROM review_prompts WHERE user_id=?', user.id);
  if (prompt?.state === 'dismissed') return { eligible: false, reason: 'dismissed' };
  if (prompt?.state === 'snoozed' && prompt.until && Date.parse(prompt.until) > now.getTime()) {
    return { eligible: false, reason: 'snoozed' };
  }
  if (!hasRealActivity(user.company_id)) return { eligible: false, reason: 'activity' };
  return { eligible: true, reason: null };
}

function hostsPlatformAdmin(companyId) {
  const emails = String(process.env.PLATFORM_ADMIN_EMAILS || '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  if (!emails.length) return false;
  return all('SELECT email FROM users WHERE company_id=?', companyId)
    .some((user) => emails.includes(String(user.email).toLowerCase()));
}

function hasRealActivity(companyId) {
  return Boolean(get(`SELECT 1 FROM sales_docs
    WHERE ${NOT_OPENING} AND company_id=? AND doc_type IN ('invoice', 'sales_debit_note') AND status NOT IN ('draft', 'void')
    UNION SELECT 1 FROM purchase_docs
    WHERE ${NOT_OPENING} AND company_id=? AND doc_type IN ('bill', 'minor_expense') AND status NOT IN ('draft', 'void')
    LIMIT 1`, companyId, companyId));
}

export const publicReviews = Router();
publicReviews.get('/reviews', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  const rows = all(`SELECT id, rating, body, display_name, display_role,
    CASE WHEN show_company=1 THEN company_label ELSE NULL END AS company_label,
    reviewed_at AS approved_at
    FROM reviews
    WHERE status='approved' AND consent_public=1
    ORDER BY reviewed_at DESC, id DESC
    LIMIT 12`);
  res.json(rows);
});

export const reviews = Router();
reviews.get('/mine', h((req, res) => {
  const review = get(`SELECT id, rating, body, display_name, display_role, show_company, company_label,
    consent_public, status, admin_note, reviewed_at, created_at, updated_at
    FROM reviews WHERE user_id=?`, req.user.id) || null;
  res.json({ review, ...reviewEligibility(req.user) });
}));

reviews.post('/', h((req, res) => {
  rateLimit(req.user.id);
  const existing = get('SELECT id FROM reviews WHERE user_id=?', req.user.id);
  const eligibility = reviewEligibility(req.user);
  if (!existing && !eligibility.eligible) {
    throw new HttpError(403, 'Todavía no puedes dejar una reseña.');
  }

  const review = validateReview(req.body);
  const now = new Date().toISOString();
  if (existing) {
    const previous = get('SELECT updated_at FROM reviews WHERE user_id=?', req.user.id);
    updateReview(req.user.id, review, nextUpdatedAt(previous.updated_at));
  } else {
    insertReview(req, review, now);
  }
  res.json({
    review: get('SELECT * FROM reviews WHERE user_id=?', req.user.id),
    eligible: false,
    reason: 'reviewed',
  });
}));

function validateReview(input = {}) {
  const rating = Number(input.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new HttpError(400, 'Selecciona una calificación de 1 a 5.');
  }
  const body = cleanText(input.body);
  if (body.length < 20 || body.length > 600) {
    throw new HttpError(400, 'La reseña debe tener entre 20 y 600 caracteres.');
  }
  if (containsContactDetails(body)) {
    throw new HttpError(400, 'No incluyas enlaces, correos ni teléfonos en la reseña.');
  }
  if (input.consent_public !== true) {
    throw new HttpError(400, 'Debes aceptar la publicación de la reseña.');
  }

  const displayName = bounded(input.display_name, 2, 80, 'El nombre');
  const displayRole = optional(input.display_role, 100, 'El cargo');
  const showCompany = input.show_company === true;
  const companyLabel = showCompany
    ? bounded(input.company_label, 2, 100, 'El nombre de la empresa')
    : null;
  return { rating, body, displayName, displayRole, showCompany, companyLabel };
}

function containsContactDetails(body) {
  const tlds = 'com|net|org|do|co|io|app|info|es|us|edu|gov|biz|me|cloud|dev|ly|link|shop|store';
  const knownTld = new RegExp(`\\b(?:[a-z0-9-]+\\.)+(?:${tlds})\\b(?:\\/\\S*)?`, 'i');
  const hasUrl = /https?:\/\/|www\./i.test(body) || knownTld.test(body);
  const hasEmail = /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/.test(body);
  const formattedPhonePattern = new RegExp(
    '(?<![\\d,.])(?:\\+?1[ .-]?)?(?:\\([2-9]\\d{2}\\)|[2-9]\\d{2})[ .-][2-9]\\d{2}[ .-]\\d{4}(?![\\d,.])',
  );
  const formattedPhone = formattedPhonePattern.test(body);
  const compactPhone = /(?<![\d,.])(?:1)?[2-9]\d{2}[2-9]\d{2}\d{4}(?![\d,.])/.test(body);
  const hasPhone = formattedPhone || compactPhone;
  return hasUrl || hasEmail || hasPhone;
}

function updateReview(userId, review, now) {
  run(`UPDATE reviews SET rating=?, body=?, display_name=?, display_role=?, show_company=?,
    company_label=?, consent_public=1, status='pending', admin_note=NULL, reviewed_by=NULL,
    reviewed_at=NULL, updated_at=? WHERE user_id=?`,
  review.rating, review.body, review.displayName, review.displayRole,
  Number(review.showCompany), review.companyLabel, now, userId);
}

function nextUpdatedAt(previous) {
  const previousTime = Date.parse(previous || '');
  const nextTime = Number.isFinite(previousTime) ? previousTime + 1 : 0;
  return new Date(Math.max(Date.now(), nextTime)).toISOString();
}

function insertReview(req, review, now) {
  insert('reviews', {
    company_id: req.cid,
    user_id: req.user.id,
    rating: review.rating,
    body: review.body,
    display_name: review.displayName,
    display_role: review.displayRole,
    show_company: Number(review.showCompany),
    company_label: review.companyLabel,
    consent_public: 1,
    status: 'pending',
    created_at: now,
    updated_at: now,
  });
}

reviews.delete('/mine', h((req, res) => {
  run('DELETE FROM reviews WHERE user_id=?', req.user.id);
  res.json({ ok: true });
}));

reviews.post('/prompt', h((req, res) => {
  const action = req.body?.action;
  if (!['snooze', 'dismiss'].includes(action)) throw new HttpError(400, 'Acción no válida.');
  const until = action === 'snooze' ? new Date(Date.now() + 14 * DAY_MS).toISOString() : null;
  const now = new Date().toISOString();
  const state = action === 'snooze' ? 'snoozed' : 'dismissed';
  run(`INSERT INTO review_prompts(user_id, state, until, updated_at) VALUES(?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET state=excluded.state, until=excluded.until,
    updated_at=excluded.updated_at`, req.user.id, state, until, now);
  res.json({ ok: true });
}));

export const platformReviews = Router();
platformReviews.use(requirePlatformAdmin);
platformReviews.get('/reviews', h((req, res) => {
  const status = String(req.query.status || 'pending');
  if (!['pending', 'approved', 'rejected', 'hidden'].includes(status)) {
    throw new HttpError(400, 'Estado no válido.');
  }
  const rows = all(`SELECT r.*, c.name AS company_name, p.name AS plan_name,
    c.created_at AS company_created_at
    FROM reviews r
    JOIN companies c ON c.id=r.company_id
    LEFT JOIN subscriptions s ON s.company_id=c.id
    LEFT JOIN plans p ON p.id=s.plan_id
    WHERE r.status=?
    ORDER BY r.created_at DESC`, status);
  res.json({ reviews: rows });
}));

platformReviews.post('/reviews/:id/moderate', h((req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Identificador no válido.');
  const review = get('SELECT * FROM reviews WHERE id=?', id);
  if (!review) throw new HttpError(404, 'No se encontró la reseña.');
  const action = req.body?.action;
  const statusByAction = { approve: 'approved', reject: 'rejected', hide: 'hidden' };
  const status = statusByAction[action];
  if (!status) throw new HttpError(400, 'Acción no válida.');
  const expectedUpdatedAt = req.body?.expected_updated_at;
  if (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt) {
    throw new HttpError(400, 'Recarga la reseña antes de moderarla.');
  }
  if (expectedUpdatedAt !== review.updated_at) {
    throw new HttpError(409, 'La reseña cambió; revísala de nuevo.');
  }

  const note = optional(req.body?.note, 1000, 'La nota');
  const now = nextUpdatedAt(review.updated_at);
  tx(() => {
    const result = run(`UPDATE reviews SET status=?, admin_note=?, reviewed_by=?, reviewed_at=?, updated_at=?
      WHERE id=? AND updated_at=?`, status, note, req.user.id, now, now, id, expectedUpdatedAt);
    if (result.changes !== 1) throw new HttpError(409, 'La reseña cambió; revísala de nuevo.');
    audit(req, `platform.review.${status}`, review.company_id, { review_id: id, note });
  });
  res.json({ id, status });
}));

function rateLimit(userId) {
  const now = Date.now();
  const hit = submitHits.get(userId) || { count: 0, start: now };
  if (now - hit.start > 60 * 60 * 1000) {
    hit.count = 0;
    hit.start = now;
  }
  hit.count += 1;
  submitHits.set(userId, hit);
  if (hit.count > 5) throw new HttpError(429, 'Has enviado varias reseñas. Inténtalo más tarde.');
}

function cleanText(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function bounded(value, min, max, label) {
  const text = cleanText(value);
  if (text.length < min || text.length > max) {
    throw new HttpError(400, `${label} debe tener entre ${min} y ${max} caracteres.`);
  }
  return text;
}

function optional(value, max, label) {
  const text = cleanText(value);
  if (text.length > max) throw new HttpError(400, `${label} admite hasta ${max} caracteres.`);
  return text || null;
}

function parseDate(value) {
  const normalized = String(value).replace(' ', 'T');
  const hasTimezone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized);
  return new Date(hasTimezone ? normalized : `${normalized}Z`);
}
