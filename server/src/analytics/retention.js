import crypto from 'node:crypto';
import { all, get, run } from '../db.js';
import { HttpError } from '../lib.js';
import { isInternalCompany } from './internal-companies.js';

export const TASK_KINDS = ['contact', 'follow_up', 'review', 'other'];
export const CLOSE_STATUSES = ['done', 'dismissed'];
export const TEMPLATE_VARIABLES = ['empresa', 'contacto', 'dias_sin_operar', 'enlace_ayuda'];
const SUBJECT_MAX = 120;
const BODY_MAX = 2000;
const NOTE_MAX = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_TEMPLATES = [
  {
    key: 'follow_up',
    subject: '¿Cómo te va con CUÁDRATE, {{empresa}}?',
    body: 'Hola {{contacto}},\n\nNotamos que hace {{dias_sin_operar}} días no registras movimientos en CUÁDRATE.\n\n'
      + '¿Hay algo en lo que podamos ayudarte para que tu negocio siga al día? '
      + 'Responde este correo o visita {{enlace_ayuda}}.',
  },
  {
    key: 'at_risk',
    subject: 'Te ayudamos a retomar tu negocio en CUÁDRATE',
    body: 'Hola {{contacto}},\n\nQueremos asegurarnos de que {{empresa}} saque el máximo provecho de CUÁDRATE.\n\n'
      + 'Si algo te frenó, cuéntanos y lo resolvemos juntos. Tienes ayuda disponible en {{enlace_ayuda}}.',
  },
  {
    key: 'reactivation',
    subject: 'Tu negocio te espera en CUÁDRATE',
    body: 'Hola {{contacto}},\n\nTu cuenta de {{empresa}} sigue activa y tus datos están seguros.\n\n'
      + 'Cuando quieras retomar, entra y registra tu próxima venta. '
      + 'Si necesitas apoyo, escríbenos desde {{enlace_ayuda}}.',
  },
];

export function ensureDefaultTemplates() {
  for (const template of DEFAULT_TEMPLATES) {
    run('INSERT OR IGNORE INTO retention_templates(key, subject, body, active) VALUES(?,?,?,1)',
      template.key, template.subject, template.body);
  }
}

export function cleanText(value, max, label) {
  const text = String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .trim();
  if (text.length > max) throw new HttpError(400, `${label} admite hasta ${max} caracteres.`);
  return text;
}

export function validateTemplateInput({ subject, body, active }) {
  const cleanSubject = cleanText(subject, SUBJECT_MAX, 'El asunto');
  const cleanBody = cleanText(body, BODY_MAX, 'El mensaje');
  if (!cleanSubject || !cleanBody) throw new HttpError(400, 'El asunto y el mensaje son obligatorios.');
  for (const text of [cleanSubject, cleanBody]) {
    for (const [, name] of text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) {
      if (!TEMPLATE_VARIABLES.includes(name)) {
        throw new HttpError(400, `La variable {{${name}}} no existe. Usa: ${TEMPLATE_VARIABLES.join(', ')}.`);
      }
    }
    if (/https?:\/\/|www\./i.test(text)) {
      throw new HttpError(400, 'No incluyas enlaces; usa la variable {{enlace_ayuda}}.');
    }
  }
  return { subject: cleanSubject, body: cleanBody, active: active === false || active === 0 ? 0 : 1 };
}

function fill(text, values) {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name) => String(values[name] ?? ''));
}

export function renderTemplate(template, values) {
  return {
    subject: fill(template.subject, values),
    paragraphs: fill(template.body, values).split(/\n{2,}/).map((part) => part.trim()).filter(Boolean),
  };
}

// ---- Baja de mensajes de seguimiento (enlace firmado, sin caducidad) ----
const signingKey = () => crypto.createHash('sha256')
  .update(`retention-optout:${process.env.SECRETS_ENCRYPTION_KEY || process.env.MFA_ENCRYPTION_KEY || 'dev-retention'}`)
  .digest();

export function signOptOutToken(companyId) {
  const payload = { cid: Number(companyId), purpose: 'retention-optout' };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', signingKey()).update(body).digest('base64url')}`;
}

export function readOptOutToken(token) {
  const [body, signature] = String(token || '').split('.');
  if (!body || !signature) return null;
  const expected = crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
  if (signature.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    return payload.purpose === 'retention-optout' && Number.isSafeInteger(payload.cid) ? payload.cid : null;
  } catch {
    return null;
  }
}

export function optOutUrl(companyId) {
  const base = String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '');
  return `${base}/api/public/retention/opt-out?token=${encodeURIComponent(signOptOutToken(companyId))}`;
}

export function applyOptOut(companyId) {
  run(`INSERT INTO company_comm_prefs(company_id, marketing_opt_out, opted_out_at) VALUES(?,1,?)
    ON CONFLICT(company_id) DO UPDATE SET marketing_opt_out=1,
    opted_out_at=COALESCE(company_comm_prefs.opted_out_at, excluded.opted_out_at)`,
  companyId, new Date().toISOString());
}

// ---- Empresas y contactos ----
export function findCustomerCompany(companyId) {
  const id = Number(companyId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Identificador no válido.');
  const company = get('SELECT id, name, trade_name FROM companies WHERE id=?', id);
  if (!company || isInternalCompany(id)) throw new HttpError(404, 'Empresa no encontrada.');
  return { id, name: company.trade_name || company.name };
}

export function contactSummary(companyId, now = new Date()) {
  const since = new Date(now.getTime() - 90 * DAY_MS).toISOString();
  const prefs = get('SELECT marketing_opt_out, opted_out_at FROM company_comm_prefs WHERE company_id=?', companyId);
  const settings = get('SELECT max_contacts_per_90_days FROM retention_settings WHERE id=1');
  const recent = all(`SELECT template_key, sent_at, channel FROM retention_contacts
    WHERE company_id=? ORDER BY sent_at DESC, id DESC LIMIT 10`, companyId);
  const count = get('SELECT COUNT(*) n FROM retention_contacts WHERE company_id=? AND sent_at>=?', companyId, since).n;
  const maxContacts = settings?.max_contacts_per_90_days ?? 2;
  return {
    opt_out: Boolean(prefs?.marketing_opt_out),
    opted_out_at: prefs?.opted_out_at || null,
    contacts: recent,
    contacts_90d: count,
    max_contacts_90d: maxContacts,
    can_contact: !prefs?.marketing_opt_out && count < maxContacts,
  };
}

export function adminContact(companyId) {
  return get(`SELECT id, name, email FROM users WHERE company_id=? AND role='admin' AND active=1
    AND email_verified_at IS NOT NULL ORDER BY id LIMIT 1`, companyId) || null;
}

export function maskEmail(email) {
  const [user = '', domain = ''] = String(email).split('@');
  return `${user.slice(0, 1)}***@${domain.slice(0, 1)}***${domain.slice(domain.lastIndexOf('.'))}`;
}

export function blockedReason(summary, contact) {
  if (summary.opt_out) return 'La empresa pidió no recibir mensajes de seguimiento.';
  if (summary.contacts_90d >= summary.max_contacts_90d) {
    return `Ya se contactó a esta empresa ${summary.contacts_90d} vez/veces en 90 días `
      + `(máximo ${summary.max_contacts_90d}).`;
  }
  if (!contact) return 'La empresa no tiene un administrador con correo verificado.';
  return null;
}

export function daysWithoutActivity(companyId, now = new Date()) {
  const health = get('SELECT last_significant_at FROM company_health WHERE company_id=?', companyId);
  if (!health?.last_significant_at) return '';
  return String(Math.max(0, Math.floor((now.getTime() - Date.parse(health.last_significant_at)) / DAY_MS)));
}

// ---- Tareas ----
export function listTasks({ status = 'open', companyId = null, limit = 100 } = {}) {
  const filters = ['t.status=?'];
  const params = [status];
  if (companyId) { filters.push('t.company_id=?'); params.push(companyId); }
  return all(`SELECT t.id, t.company_id, COALESCE(c.trade_name, c.name) AS company_name, t.kind, t.status,
      t.due_at, t.note, t.created_at, t.closed_at
    FROM retention_tasks t JOIN companies c ON c.id=t.company_id
    WHERE ${filters.join(' AND ')}
    ORDER BY t.due_at IS NULL, t.due_at, t.id LIMIT ?`, ...params, Math.min(Number(limit) || 100, 200));
}

export function validateDueDate(value) {
  if (value == null || value === '') return null;
  const text = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) {
    throw new HttpError(400, 'La fecha debe tener el formato AAAA-MM-DD.');
  }
  return text;
}
