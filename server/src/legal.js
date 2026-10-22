import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, db, get, insert, run, tx } from './db.js';
import { Router } from 'express';
import { h, HttpError, verifyPassword } from './lib.js';
import { audit, verifyAccountMfa } from './routes/auth.js';
import { sendPlatformMail } from './mailer.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../legal');
export const entity = JSON.parse(fs.readFileSync(path.join(root, 'entity.json'), 'utf8'));
export const mandatoryLegal = ['terminos', 'privacidad', 'tratamiento-datos'];
const docs = fs.readdirSync(root).filter((name) => name.endsWith('.md')).map((name) => {
  const raw = fs.readFileSync(path.join(root, name), 'utf8');
  const match = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
  if (!match) return null;
  const meta = Object.fromEntries(match[1].split('\n').map((line) => {
    const index = line.indexOf(':');
    return [line.slice(0, index).trim(), line.slice(index + 1).trim().replace(/^['"]|['"]$/g, '')];
  }));
  return { ...meta, source: match[2] };
}).filter((doc) => doc?.slug);

export function legalDocuments() {
  return docs.map((doc) => {
    const missing = new Set();
    // FECHA_VERSION se deriva de la versión del documento (AAAA-MM-DD…) y se muestra como dd/mm/aaaa.
    const versionDate = String(doc.version).match(/^(\d{4})-(\d{2})-(\d{2})/);
    const derived = { FECHA_VERSION: versionDate ? `${versionDate[3]}/${versionDate[2]}/${versionDate[1]}` : null };
    const body = doc.source.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_whole, key) => {
      const envKey = `LEGAL_${key}`;
      const value = Object.hasOwn(process.env, envKey) ? process.env[envKey] : (entity[key] ?? derived[key]);
      if (value == null || value === '') { missing.add(key); return `[PENDIENTE: ${key}]`; }
      // Sin escapar: el cliente muestra el texto con React (que ya escapa) y nunca como HTML.
      return String(value);
    });
    const list = [...missing];
    return { slug: doc.slug, title: doc.title, version: doc.version, draft: /-borrador$/.test(doc.version) || list.length > 0, missing: list, body };
  });
}
export function assertFinalLegal() {
  if (process.env.LEGAL_ENFORCE_FINAL !== '1') return;
  const pending = legalDocuments().filter((doc) => mandatoryLegal.includes(doc.slug) && doc.draft);
  if (pending.length) throw new HttpError(503, `No se puede continuar: documentos legales obligatorios pendientes de revisión o datos: ${pending.map((doc) => doc.title).join(', ')}.`);
}

export const publicLegal = Router();
publicLegal.get('/legal', (_req, res) => res.json(legalDocuments().map(({ body, ...doc }) => doc)));
publicLegal.get('/legal/:slug', h((req, res) => {
  if (!/^[a-z0-9-]+$/.test(req.params.slug)) throw new HttpError(404, 'Documento no encontrado.');
  const doc = legalDocuments().find((item) => item.slug === req.params.slug);
  if (!doc) throw new HttpError(404, 'Documento no encontrado.');
  res.json(doc);
}));

function pendingFor(userId, companyId) {
  const accepted = new Map();
  for (const row of all('SELECT slug, version FROM legal_acceptances WHERE user_id=? AND company_id=? ORDER BY accepted_at DESC, id DESC', userId, companyId)) {
    if (!accepted.has(row.slug)) accepted.set(row.slug, row.version);
  }
  return legalDocuments().filter((doc) => mandatoryLegal.includes(doc.slug) && accepted.get(doc.slug) !== doc.version)
    .map(({ slug, title, version }) => ({ slug, title, version }));
}
export const legalAccount = Router();
legalAccount.get('/legal/status', (req, res) => res.json({ pending: pendingFor(req.user.id, req.cid) }));
legalAccount.post('/legal/accept', h((req, res) => {
  const wanted = [...new Set(Array.isArray(req.body?.slugs) ? req.body.slugs : [])];
  const pending = pendingFor(req.user.id, req.cid);
  if (!wanted.length || wanted.some((slug) => !pending.some((item) => item.slug === slug))) throw new HttpError(400, 'Selecciona los documentos pendientes válidos.');
  const docsNow = legalDocuments();
  tx(() => wanted.forEach((slug) => {
    const doc = docsNow.find((item) => item.slug === slug);
    insert('legal_acceptances', { user_id: req.user.id, company_id: req.cid, slug, version: doc.version, accepted_at: new Date().toISOString(), ip: req.ip || null, user_agent: req.get('user-agent') || null });
  }));
  res.json({ pending: pendingFor(req.user.id, req.cid) });
}));

const accountLimits = new Map();
function companyAdmin(req) { if (req.user.role !== 'admin') throw new HttpError(403, 'Solo un administrador de la empresa puede realizar esta acción.'); }
async function goodPassword(req, password) { const row = get('SELECT password_hash FROM users WHERE id=? AND company_id=?', req.user.id, req.cid); if (!row || !(await verifyPassword(String(password || ''), row.password_hash))) throw new HttpError(401, 'La contraseña no es correcta.'); }
function exportCompany(cid) {
  const company = get('SELECT * FROM companies WHERE id=?', cid);
  const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((row) => row.name);
  const owned = new Map();
  const secret = /password_hash|token|secret|recovery|session/i;
  for (const table of tables) {
    const columns = all(`PRAGMA table_info("${table}")`).map((col) => col.name);
    if (!columns.includes('company_id') || table === 'platform_audit') continue;
    let rows = all(`SELECT * FROM "${table}" WHERE company_id=?`, cid);
    const safeRows = rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !secret.test(key))));
    owned.set(table, safeRows);
  }
  // Las tablas sin company_id se recorren desde FK hacia tablas ya incluidas; solo se siguen claves directas.
  let changed = true;
  while (changed) {
    changed = false;
    for (const table of tables) {
      if (owned.has(table) || ['users', 'sessions', 'platform_audit', 'legal_acceptances'].includes(table)) continue;
      const found = new Map();
      for (const fk of all(`PRAGMA foreign_key_list("${table}")`)) {
        const parents = owned.get(fk.table);
        if (!parents?.length) continue;
        const parentCol = fk.to || 'id';
        const ids = [...new Set(parents.map((row) => row[parentCol]).filter((id) => id != null))];
        for (let start = 0; start < ids.length; start += 400) {
          const slice = ids.slice(start, start + 400);
          for (const row of all(`SELECT rowid AS __rowid, * FROM "${table}" WHERE "${fk.from}" IN (${slice.map(() => '?').join(',')})`, ...slice)) found.set(row.__rowid, row);
        }
      }
      if (found.size) {
        owned.set(table, [...found.values()].map(({ __rowid, ...row }) => Object.fromEntries(Object.entries(row).filter(([key]) => !secret.test(key)))));
        changed = true;
      }
    }
  }
  const safeCompany = { ...company };
  if (safeCompany.ecf_settings) {
    const settings = JSON.parse(safeCompany.ecf_settings);
    safeCompany.ecf_settings = JSON.stringify({
      ...Object.fromEntries(Object.entries(settings).filter(([key]) => !['cert_p12', 'cert_password'].includes(key))),
      has_certificate: Boolean(settings.cert_p12),
    });
  }
  if (safeCompany.mail_settings) {
    const settings = JSON.parse(safeCompany.mail_settings);
    safeCompany.mail_settings = JSON.stringify({ ...settings, pass: undefined, has_password: Boolean(settings.pass) });
  }
  owned.set('companies', [safeCompany]);
  const companyUsers = all('SELECT id, company_id, name, email, role, active, created_at FROM users WHERE company_id=?', cid);
  owned.set('users', companyUsers);
  const userIds = companyUsers.map((user) => user.id);
  if (userIds.length) {
    const invitations = all(`SELECT * FROM user_invitations WHERE user_id IN (${userIds.map(() => '?').join(',')})`, ...userIds);
    owned.set('user_invitations', invitations.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !secret.test(key)))));
  }
  owned.set('tour_progress', userIds.length
    ? all(`SELECT user_id,tour_id,status,step,updated_at FROM tour_progress WHERE user_id IN (${userIds.map(() => '?').join(',')})`, ...userIds)
    : []);
  owned.set('legal_acceptances', all('SELECT slug, version, accepted_at FROM legal_acceptances WHERE company_id=?', cid));
  return { exported_at: new Date().toISOString(), schema_version: 1, company_id: cid, data: Object.fromEntries(owned) };
}
export const account = Router();
account.get('/account/status', (req, res) => {
  const subscription = get('SELECT status, closing_at, deletion_due_at FROM subscriptions WHERE company_id=?', req.cid);
  const acceptances = all('SELECT slug, version, accepted_at FROM legal_acceptances WHERE user_id=? AND company_id=? ORDER BY accepted_at DESC, id DESC', req.user.id, req.cid);
  res.json({ subscription, acceptances });
});
account.get('/account/export', h(async (req, res) => {
  companyAdmin(req);
  const key = `${req.user.id}:${Date.now() - (Date.now() % 3600000)}`;
  const count = accountLimits.get(key) || 0;
  if (count >= 3) throw new HttpError(429, 'Límite de exportaciones alcanzado. Intenta más tarde.');
  await goodPassword(req, req.get('x-account-password'));
  accountLimits.set(key, count + 1);
  res.setHeader('Content-Disposition', `attachment; filename="devs-erp-empresa-${req.cid}.json"`);
  res.json(exportCompany(req.cid));
}));
account.post('/account/delete', h(async (req, res) => {
  companyAdmin(req);
  const key = `delete:${req.user.id}:${Date.now() - (Date.now() % 3600000)}`;
  const count = accountLimits.get(key) || 0;
  if (count >= 5) throw new HttpError(429, 'Límite de intentos alcanzado. Intenta de nuevo más tarde.');
  try { await goodPassword(req, req.body?.password); } catch (error) { if (error.status === 401) accountLimits.set(key, count + 1); throw error; }
  if (req.body?.confirm !== 'ELIMINAR MI CUENTA') { accountLimits.set(key, count + 1); throw new HttpError(400, 'Escribe ELIMINAR MI CUENTA para confirmar.'); }
  if (get('SELECT enabled_at FROM user_mfa WHERE user_id=?', req.user.id)?.enabled_at && !verifyAccountMfa(req.user.id, req.body?.mfa_code)) { accountLimits.set(key, count + 1); throw new HttpError(401, 'El código 2FA no es válido.'); }
  const cid = req.cid;
  const recipients = all("SELECT email FROM users WHERE company_id=? AND role='admin'", cid).map((row) => row.email).filter(Boolean);
  try { purgeCompany(cid, req.user.id, 'owner', { requireClosed: false, ownerDelete: true }); }
  catch (error) { if (/superadministrador/i.test(error.message)) throw new HttpError(400, 'Esta empresa aloja a un superadministrador y no puede eliminarse.'); throw error; }
  const text = 'Se eliminaron la empresa y sus datos asociados, incluidos usuarios, facturas, clientes, productos, contabilidad, configuración, documentos y adjuntos. Los respaldos pueden conservar copias hasta completar la rotación de respaldos. La conservación de registros contables y fiscales que exija la ley es responsabilidad de la empresa. Podías descargar tus datos antes de solicitar la eliminación.';
  for (const to of recipients) sendPlatformMail({ to, subject: 'Tu cuenta de CUÁDRATE fue eliminada', text }).catch(() => {});
  res.json({ ok: true });
}));
account.post('/account/close', h(async (req, res) => {
  companyAdmin(req);
  if (req.body?.confirm !== 'CERRAR MI CUENTA') throw new HttpError(400, 'Escribe CERRAR MI CUENTA para confirmar.');
  await goodPassword(req, req.body?.password);
  const now = new Date(); const due = new Date(now.getTime() + 90 * 86400000).toISOString();
  tx(() => {
    run("UPDATE subscriptions SET status='canceled', closing_at=?, deletion_due_at=?, updated_at=? WHERE company_id=?", now.toISOString(), due, now.toISOString(), req.cid);
    run("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE company_id=? AND role<>'admin')", req.cid);
  });
  audit(req, 'account.closing_started', req.cid, { deletion_due_at: due });
  sendPlatformMail({ to: req.user.email, subject: 'Tu cuenta de CUÁDRATE fue cerrada', text: `Tu cuenta quedó en solo lectura y está programada para eliminarse el ${due}. Puedes reabrirla antes de esa fecha desde Configuración → Privacidad, como administrador.` }).catch(() => {});
  const recipients = String(process.env.PLATFORM_ADMIN_EMAILS || '').split(',').map((email) => email.trim()).filter(Boolean);
  for (const to of recipients) sendPlatformMail({ to, subject: 'Cuenta programada para eliminación', text: `La empresa ${req.cid} cerró su cuenta. Fecha límite: ${due}.` }).catch(() => {});
  res.json({ closing_at: now.toISOString(), deletion_due_at: due });
}));
account.post('/account/reopen', h(async (req, res) => {
  companyAdmin(req); await goodPassword(req, req.body?.password);
  const row = get('SELECT deletion_due_at FROM subscriptions WHERE company_id=? AND status=?', req.cid, 'canceled');
  if (!row || !row.deletion_due_at || Date.parse(row.deletion_due_at) <= Date.now()) throw new HttpError(400, 'El plazo para reabrir la cuenta venció.');
  run("UPDATE subscriptions SET status='active', closing_at=NULL, deletion_due_at=NULL, updated_at=? WHERE company_id=?", new Date().toISOString(), req.cid);
  res.json({ ok: true });
}));

export function purgeCompany(cid, actor = null, action = 'manual', { requireClosed = true, ownerDelete = false } = {}) {
  const company = get('SELECT id, name FROM companies WHERE id=?', cid);
  if (!company) throw new HttpError(404, 'No se encontró la empresa.');
  // Nunca se elimina la empresa de un superadministrador (se perdería el acceso a la plataforma).
  const platformEmails = String(process.env.PLATFORM_ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
  const hostsPlatformAdmin = all('SELECT email FROM users WHERE company_id=?', cid).some((user) => platformEmails.includes(String(user.email).toLowerCase()));
  if (hostsPlatformAdmin) throw new HttpError(400, 'Esta empresa aloja a un superadministrador y no puede eliminarse.');
  const subscription = get('SELECT status, deletion_due_at FROM subscriptions WHERE company_id=?', cid);
  if (requireClosed && subscription?.status !== 'canceled') throw new HttpError(400, 'Solo pueden eliminarse empresas con la cuenta cerrada (cancelada).');
  tx(() => {
    const auditCount = Number(get('SELECT COUNT(*) AS n FROM audit_log WHERE company_id=?', cid)?.n || 0);
    run('INSERT INTO audit_log_purge(company_id) VALUES(?)', cid);
    run('DELETE FROM audit_log WHERE company_id=?', cid);
    run('DELETE FROM audit_log_purge WHERE company_id=?', cid);
    run('INSERT INTO platform_audit(actor_user_id, action, target_company_id, detail) VALUES(?,?,?,?)', ownerDelete ? null : actor, 'company.audit_log_purged', null, JSON.stringify({ company_id: cid, rows: auditCount, trigger: action, purged_at: new Date().toISOString() }));
    run('DELETE FROM reviews WHERE company_id=? OR user_id IN (SELECT id FROM users WHERE company_id=?)', cid, cid);
    if (!ownerDelete) run('INSERT INTO platform_audit(actor_user_id, action, target_company_id, detail) VALUES(?,?,?,?)', actor, 'company.purged', null, JSON.stringify({ company_id: cid, company: company.name, actor_user_id: actor, trigger: action, purged_at: new Date().toISOString() }));
    run('UPDATE platform_audit SET actor_user_id=NULL WHERE actor_user_id IN (SELECT id FROM users WHERE company_id=?)', cid);
    run('UPDATE platform_audit SET target_company_id=NULL WHERE target_company_id=?', cid);
    const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'platform_audit'").map((row) => row.name);
    const selected = new Map();
    const companyTables = new Set();
    for (const table of tables) {
      const cols = all(`PRAGMA table_info("${table}")`).map((col) => col.name);
      if (!cols.includes('company_id')) continue;
      companyTables.add(table);
      const rows = all(`SELECT rowid AS __rowid, * FROM "${table}" WHERE company_id=?`, cid);
      if (rows.length) selected.set(table, new Map(rows.map((row) => [row.__rowid, row])));
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const table of tables) {
        if (selected.has(table) || companyTables.has(table)) continue;
        // Las filas hijas se reúnen por TODAS sus claves foráneas hacia tablas de la empresa (si no, quedarían huérfanas).
        const found = new Map();
        for (const fk of all(`PRAGMA foreign_key_list("${table}")`)) {
          const parents = selected.get(fk.table);
          if (!parents?.size) continue;
          const ids = [...new Set([...parents.values()].map((row) => row[fk.to || 'id']).filter((value) => value != null))];
          for (let start = 0; start < ids.length; start += 400) {
            const part = ids.slice(start, start + 400);
            for (const row of all(`SELECT rowid AS __rowid, * FROM "${table}" WHERE "${fk.from}" IN (${part.map(() => '?').join(',')})`, ...part)) found.set(row.__rowid, row);
          }
        }
        if (found.size) { selected.set(table, found); changed = true; }
      }
    }
    const ordered = [];
    const visiting = new Set();
    const visited = new Set();
    const visit = (table) => {
      if (visited.has(table) || visiting.has(table)) return;
      visiting.add(table);
      for (const fk of all(`PRAGMA foreign_key_list("${table}")`)) if (selected.has(fk.table)) visit(fk.table);
      visiting.delete(table);
      visited.add(table);
      ordered.push(table);
    };
    for (const table of selected.keys()) visit(table);
    for (const table of ordered.reverse()) {
      const rows = selected.get(table);
      const ids = [...rows.keys()];
      for (let start = 0; start < ids.length; start += 400) {
        const part = ids.slice(start, start + 400);
        try { run(`DELETE FROM "${table}" WHERE rowid IN (${part.map(() => '?').join(',')})`, ...part); }
        catch (error) { error.message = `${table}: ${error.message}`; throw error; }
      }
    }
    run('DELETE FROM companies WHERE id=?', cid);
  });
  if (ownerDelete) run('INSERT INTO platform_audit(actor_user_id, action, target_company_id, detail) VALUES(NULL,?,NULL,?)', 'company.deleted_by_owner', JSON.stringify({ company_id: cid, deleted_at: new Date().toISOString() }));
  return true;
}
export function pendingDeletion() { return all(`SELECT c.id, c.name, s.closing_at, s.deletion_due_at FROM companies c JOIN subscriptions s ON s.company_id=c.id WHERE s.status='canceled' AND s.deletion_due_at IS NOT NULL AND s.deletion_due_at<=? ORDER BY s.deletion_due_at`, new Date().toISOString()); }
export function startPurgeScheduler() {
  const tick = () => {
    const recipients = String(process.env.PLATFORM_ADMIN_EMAILS || '').split(',').map((email) => email.trim()).filter(Boolean);
    for (const notice of [30, 7, 1]) {
      const date = new Date(Date.now() + notice * 86400000).toISOString().slice(0, 10);
      for (const row of all("SELECT c.id, c.name, s.deletion_due_at FROM companies c JOIN subscriptions s ON s.company_id=c.id WHERE s.status='canceled' AND substr(s.deletion_due_at,1,10)=? AND NOT EXISTS (SELECT 1 FROM account_deletion_notices n WHERE n.company_id=c.id AND n.days_before=?)", date, notice)) {
        for (const to of recipients) sendPlatformMail({ to, subject: `Eliminación de cuenta en ${notice} día(s)`, text: `La empresa ${row.name} (${row.id}) vence el ${row.deletion_due_at}.` }).catch(() => {});
        run('INSERT OR IGNORE INTO account_deletion_notices(company_id, days_before, sent_at) VALUES(?,?,?)', row.id, notice, new Date().toISOString());
      }
      for (const row of all("SELECT c.id,s.deletion_due_at FROM companies c JOIN subscriptions s ON s.company_id=c.id WHERE s.status='canceled' AND substr(s.deletion_due_at,1,10)=? AND NOT EXISTS (SELECT 1 FROM account_deletion_notices n WHERE n.company_id=c.id AND n.days_before=?)", date, notice + 1000)) {
        for (const admin of all("SELECT email FROM users WHERE company_id=? AND role='admin'", row.id)) sendPlatformMail({ to: admin.email, subject: `Tu cuenta se eliminará en ${notice} día(s)`, text: `La cuenta de tu empresa está programada para eliminarse el ${row.deletion_due_at}. Para conservarla, inicia sesión como administrador y reábrela desde Configuración → Privacidad antes de esa fecha.` }).catch(() => {});
        run('INSERT OR IGNORE INTO account_deletion_notices(company_id, days_before, sent_at) VALUES(?,?,?)', row.id, notice + 1000, new Date().toISOString());
      }
    }
    if (process.env.AUTO_PURGE !== '1') return;
    for (const row of pendingDeletion()) { try { purgeCompany(row.id, null, 'scheduler'); } catch (error) { console.error('No se pudo purgar empresa vencida:', error); } }
  };
  tick(); return setInterval(tick, 60 * 60 * 1000).unref();
}
