import { Router } from 'express';
import { all, get, insert, run, tx, seedCompany, seedDemo, ensureDefaults } from '../db.js';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { h, HttpError, hashPassword, verifyPassword, newToken, hashToken } from '../lib.js';
import { sendPlatformMail } from '../mailer.js';
import { ensureLedger } from '../ledger.js';
import { resolvePermissions, resolveProfile } from '../permissions.js';
import { ensureCompanySubscription } from '../subscription.js';
import { assertFinalLegal, legalDocuments, mandatoryLegal } from '../legal.js';
import { normalizeIdentification } from '../dgii.js';
import { notifyPlatformOfSignup } from '../signup-alerts.js';
import { recordActivity } from '../analytics/events.js';

export const auth = Router();

const FAKE_PASSWORD_HASH = '00000000000000000000000000000000:' + '00'.repeat(64);
import { securityEvent } from '../security-log.js';
import { companyModules } from '../modules.js';
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const loginFailures = new Map();
const attempts = new Map();
const verifiedRequired = () => process.env.REQUIRE_EMAIL_VERIFICATION === '1';
const platformEmails = () => new Set(String(process.env.PLATFORM_ADMIN_EMAILS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
export function isPlatformAdmin(user) { return Boolean(user?.email && platformEmails().has(user.email.toLowerCase())); }
let cachedMfaValue, cachedMfaKey, warnedMfaDevelopment = false;
function mfaKey() {
  if (!process.env.MFA_ENCRYPTION_KEY && process.env.NODE_ENV === 'production') throw new HttpError(500, 'Falta configurar MFA_ENCRYPTION_KEY.');
  const value = process.env.MFA_ENCRYPTION_KEY;
  if (!value && !warnedMfaDevelopment) {
    console.warn('[MFA] MFA_ENCRYPTION_KEY no configurada; usando clave de desarrollo.');
    warnedMfaDevelopment = true;
  }
  if (!cachedMfaKey || cachedMfaValue !== value) {
    cachedMfaKey = crypto.scryptSync(value || 'devs-erp-mfa-development-key', 'devs-erp-mfa', 32);
    cachedMfaValue = value;
  }
  return cachedMfaKey;
}
function encryptSecret(secret) {
  const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', mfaKey(), iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.');
}
function decryptSecret(encrypted) {
  const [iv, tag, data] = encrypted.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', mfaKey(), iv); decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
function totp(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  let bits = 0; let value = 0; const bytes = [];
  for (const char of secret.toUpperCase().replace(/=+$/, '')) {
    const digit = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char);
    if (digit < 0) throw new HttpError(400, 'Secreto 2FA inválido.');
    value = (value << 5) | digit; bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const digest = crypto.createHmac('sha1', Buffer.from(bytes)).update(msg).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
function verifyTotp(secret, code, lastStep) {
  const current = Math.floor(Date.now() / 30_000);
  for (const step of [current - 1, current, current + 1]) {
    const expected = Buffer.from(totp(secret, step)); const supplied = Buffer.from(String(code || ''));
    if (step > Number(lastStep ?? -1) && supplied.length === expected.length && crypto.timingSafeEqual(expected, supplied)) return step;
  }
  return null;
}
export function verifyAccountMfa(userId, code) {
  if (!code) return false;
  const record = get('SELECT * FROM user_mfa WHERE user_id=? AND enabled_at IS NOT NULL', userId);
  if (!record) return false;
  const step = verifyTotp(decryptSecret(record.secret_enc), code, record.last_used_step);
  if (step === null) return false;
  run('UPDATE user_mfa SET last_used_step=? WHERE user_id=?', step, userId);
  return true;
}
export function requirePlatformAdmin(req, _res, next) {
  if (!isPlatformAdmin(req.user) || !req.mfaVerified) return next(new HttpError(403, 'Acceso reservado al superadministrador con 2FA verificada.'));
  next();
}
export function audit(req, action, targetCompanyId = null, detail = {}) {
  run('INSERT INTO platform_audit(actor_user_id,action,target_company_id,detail,ip) VALUES(?,?,?,?,?)', req.user?.id || null, action, targetCompanyId, JSON.stringify(detail), req.ip || null);
}
export function limit(key, max, windowMs, res) {
  const now = Date.now();
  if (attempts.size > 5000) for (const [k, hits] of attempts) if (!hits.some((at) => now - at < windowMs)) attempts.delete(k);
  const rows = (attempts.get(key) || []).filter((at) => now - at < windowMs);
  if (rows.length >= max) {
    const seconds = Math.max(1, Math.ceil((windowMs - (now - rows[0])) / 1000));
    res.set('Retry-After', String(seconds));
    throw new HttpError(429, 'Demasiadas solicitudes. Intenta de nuevo más tarde.');
  }
  rows.push(now);
  attempts.set(key, rows);
}
// Los correos se envían sin esperar: la respuesta tarda igual exista o no la cuenta y un fallo de SMTP no rompe la petición.
function sendInBackground(message) {
  sendPlatformMail(message).catch((error) => console.error('[correo de plataforma] no se pudo enviar:', error.message));
}
function issueVerification(userId, email) {
  const token = newToken();
  run("UPDATE users SET email_verification_token_hash=?, email_verification_expires_at=datetime('now','+48 hours') WHERE id=?", hashToken(token), userId);
  const url = `${String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '')}/verificar-correo?token=${encodeURIComponent(token)}`;
  sendInBackground({ to: email, subject: 'Verifica tu correo de CUÁDRATE', template: {
    preheader: 'Falta un paso para activar tu cuenta de CUÁDRATE.',
    title: 'Confirma tu correo electrónico',
    paragraphs: ['¡Bienvenido a CUÁDRATE! Solo falta un paso para activar tu cuenta.', 'Confirma que esta dirección de correo es tuya para empezar a facturar, controlar tu inventario y llevar tus cuentas al día.'],
    button: { label: 'Confirmar mi correo', url },
    note: 'Por seguridad, este enlace vence en 48 horas. Si no creaste una cuenta en CUÁDRATE, puedes ignorar este correo.' } });
}
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export function sessionRenewAfterMs(value) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes > 0 ? minutes * 60 * 1000 : 5 * 60 * 1000;
}
export const SESSION_RENEW_AFTER_MS = sessionRenewAfterMs(process.env.SESSION_RENEW_MINUTES);
const sessionExpiry = () => new Date(Date.now() + SESSION_TTL_MS).toISOString();

function failureKey(kind, value) { return value ? `${kind}:${value}` : null; }
function recentFailures(key, now = Date.now()) {
  if (!key) return [];
  const hits = (loginFailures.get(key) || []).filter((at) => now - at < LOGIN_WINDOW_MS);
  if (hits.length) loginFailures.set(key, hits); else loginFailures.delete(key);
  return hits;
}
function assertLoginAllowed(req, res, email) {
  const keys = [failureKey('email', email), failureKey('ip', req.ip || req.socket?.remoteAddress || 'unknown')].filter(Boolean);
  let waitMs = 0;
  for (const key of keys) {
    const hits = recentFailures(key);
    if (hits.length >= LOGIN_MAX_FAILURES) waitMs = Math.max(waitMs, LOGIN_WINDOW_MS - (Date.now() - hits[0]));
  }
  if (waitMs > 0) {
    const seconds = Math.max(1, Math.ceil(waitMs / 1000));
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    res.set('Retry-After', String(seconds));
    securityEvent('login_bloqueado', { ip: req.ip, email, espera_s: seconds });
    throw new HttpError(429, `Demasiados intentos. Intenta de nuevo en ${minutes} minutos.`);
  }
  return keys;
}
function recordLoginFailure(keys) {
  const now = Date.now();
  for (const key of keys) loginFailures.set(key, [...recentFailures(key, now), now]);
}
function clearLoginFailures(keys) {
  for (const key of keys) loginFailures.delete(key);
}

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const key of loginFailures.keys()) recentFailures(key, now);
}, 60_000);
cleanupTimer.unref();

function sessionPayload(userId, verified = false, includeLogo = false) {
  const user = get('SELECT id, name, email, role, company_id, profile_id, email_verified_at FROM users WHERE id=?', userId);
  // Lista blanca: la fila de la empresa guarda el certificado de firma electrónica y su clave (ecf_settings),
  // que nunca deben viajar a los usuarios en el inicio de sesión ni en /auth/me.
  const company = get(`SELECT id, name, trade_name, rnc, address, city, phone, email, website, currency, regime, invoice_terms, ui_mode, ui_mode_pending, ui_skin,
    created_at${includeLogo ? ', logo' : ''} FROM companies WHERE id=?`, user.company_id);
  // Solo para mostrar u ocultar menús; el servidor vuelve a comprobar con requireModule.
  if (company) company.modules = companyModules(user.company_id);
  const accepted = new Map();
  for (const row of all('SELECT slug, version FROM legal_acceptances WHERE user_id=? AND company_id=? ORDER BY accepted_at DESC, id DESC', userId, user.company_id)) {
    if (!accepted.has(row.slug)) accepted.set(row.slug, row.version);
  }
  const legal_pending = legalDocuments().filter((doc) => mandatoryLegal.includes(doc.slug) && accepted.get(doc.slug) !== doc.version).map(({ slug, title, version }) => ({ slug, title, version }));
  return { user: { ...user, legal_pending, platform_admin: isPlatformAdmin(user), mfa_enabled: Boolean(get('SELECT enabled_at FROM user_mfa WHERE user_id=?', userId)?.enabled_at), mfa_verified: verified, permissions: resolvePermissions(user), profile: resolveProfile(user) }, company };
}

function assertPasswordPolicy(password, email, name) {
  const value = String(password || '');
  if (value.length < 8 || value.toLowerCase() === String(email).toLowerCase() || value.toLowerCase() === String(name).trim().toLowerCase())
    throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres y ser distinta del correo y del nombre.');
}

auth.post('/accept-invitation', h(async (req, res) => {
  limit(`invite-ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`, 20, 10 * 60 * 1000, res);
  limit(`invite-token:${req.ip || req.socket?.remoteAddress || 'unknown'}`, 10, 10 * 60 * 1000, res);
  const token = String(req.body?.token || '');
  const invitation = token && get(`SELECT i.id,i.user_id,u.email,u.name FROM user_invitations i JOIN users u ON u.id=i.user_id
    WHERE i.token_hash=? AND i.used_at IS NULL AND julianday(i.expires_at)>julianday('now') AND u.active=0`, hashToken(token));
  if (!invitation) throw new HttpError(400, 'La invitación no es válida o venció. Solicita un nuevo enlace.');
  assertPasswordPolicy(req.body?.password, invitation.email, invitation.name);
  const passwordHash = await hashPassword(req.body.password);
  tx(() => {
    run('UPDATE users SET password_hash=?,active=1,email_verified_at=datetime(\'now\') WHERE id=?', passwordHash, invitation.user_id);
    run("UPDATE user_invitations SET used_at=datetime('now') WHERE id=?", invitation.id);
  });
  const acceptedUser = get('SELECT company_id FROM users WHERE id=?', invitation.user_id);
  recordActivity(acceptedUser.company_id, 'user_registered', { module: 'settings', userId: invitation.user_id, dedupeKey: `user_registered:${invitation.user_id}` });
  res.json({ ok: true, message: 'Tu cuenta está activa. Ya puedes iniciar sesión.' });
}));

auth.post('/register', h(async (req, res) => {
  const { name, email, password, company_name, rnc, demo, accept_terms } = req.body || {};
  assertFinalLegal();
  limit(`register:${req.ip || req.socket?.remoteAddress || 'unknown'}`, 5, 60 * 60 * 1000, res);
  if (req.body?.website) return res.status(201).json({ ok: true });
  if (!name || !email || !password || !company_name) throw new HttpError(400, 'Completa todos los campos obligatorios.');
  const mail = String(email).trim().toLowerCase();
  if (String(password).length < 8 || String(password).toLowerCase() === mail || String(password).toLowerCase() === String(name).trim().toLowerCase()) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres y ser distinta del correo y del nombre.');
  if (platformEmails().has(mail)) throw new HttpError(403, 'Esta cuenta de superadministrador debe ser aprovisionada por la administración de la plataforma.');
  if (accept_terms !== true) throw new HttpError(400, 'Debes aceptar los documentos legales para crear la cuenta.');
  if (get('SELECT id FROM users WHERE email=?', mail)) throw new HttpError(409, 'Ya existe una cuenta con ese correo.');
  const normalizedRnc = normalizeIdentification(rnc);
  if (normalizedRnc && all('SELECT id, rnc FROM companies WHERE rnc IS NOT NULL').some((company) => normalizeIdentification(company.rnc) === normalizedRnc))
    throw new HttpError(409, 'Ese RNC ya está registrado en otra cuenta. Si es tu empresa, contacta a soporte.');
  const token = newToken();
  const verificationToken = newToken();
  const passwordHash = await hashPassword(password);
  const userId = tx(() => {
    const cid = insert('companies', { name: company_name, rnc: rnc || null, email: mail, ui_mode: 'advanced', ui_mode_pending: 1 });
    ensureCompanySubscription(cid);
    seedCompany(cid);
    ensureDefaults(cid);
    if (demo && process.env.ALLOW_DEMO_REGISTER === '1') seedDemo(cid);
    ensureLedger(cid);
    const adminProfile = get("SELECT id FROM role_profiles WHERE company_id=? AND name='Administrador'", cid);
    const uid = insert('users', { company_id: cid, name, email: mail, password_hash: passwordHash, role: 'admin', profile_id: adminProfile?.id ?? null, email_verified_at: verifiedRequired() ? null : new Date().toISOString(), email_verification_token_hash: hashToken(verificationToken), email_verification_expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString() });
    const documents = legalDocuments();
    for (const slug of mandatoryLegal) {
      const doc = documents.find((item) => item.slug === slug);
      if (doc) insert('legal_acceptances', { user_id: uid, company_id: cid, slug, version: doc.version, accepted_at: new Date().toISOString(), ip: req.ip || null, user_agent: req.get('user-agent') || null });
    }
    insert('sessions', { token: hashToken(token), token_hash: hashToken(token), user_id: uid, expires_at: sessionExpiry() });
    return uid;
  });
  const registeredUser = get('SELECT company_id FROM users WHERE id=?', userId);
  recordActivity(registeredUser.company_id, 'registered', { module: 'settings', dedupeKey: 'milestone:registered' });
  recordActivity(registeredUser.company_id, 'user_registered', { module: 'settings', userId, dedupeKey: `user_registered:${userId}` });
  const url = `${String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '')}/verificar-correo?token=${encodeURIComponent(verificationToken)}`;
  sendInBackground({ to: mail, subject: 'Verifica tu correo de CUÁDRATE', template: {
    preheader: 'Falta un paso para activar tu cuenta de CUÁDRATE.',
    title: 'Confirma tu correo electrónico',
    paragraphs: ['¡Bienvenido a CUÁDRATE! Solo falta un paso para activar tu cuenta.', 'Confirma que esta dirección de correo es tuya para empezar a facturar, controlar tu inventario y llevar tus cuentas al día.'],
    button: { label: 'Confirmar mi correo', url },
    note: 'Por seguridad, este enlace vence en 48 horas. Si no creaste una cuenta en CUÁDRATE, puedes ignorar este correo.' } });
  notifyPlatformOfSignup({ companyName: company_name, rnc, contactName: name, contactEmail: mail });
  if (verifiedRequired()) {
    run('DELETE FROM sessions WHERE user_id=?', userId);
    return res.status(201).json({ needs_verification: true, email: mail });
  }
  res.status(201).json({ token, ...sessionPayload(userId) });
}));

auth.post('/login', h(async (req, res) => {
  assertFinalLegal();
  const { email, password } = req.body || {};
  const mail = String(email || '').trim().toLowerCase();
  const keys = assertLoginAllowed(req, res, mail);
  const user = get('SELECT * FROM users WHERE email=?', mail);
  const passwordValid = user?.active ? await verifyPassword(String(password || ''), user.password_hash) : await verifyPassword(String(password || ''), FAKE_PASSWORD_HASH);
  if (!user || !user.active || !passwordValid) {
    recordLoginFailure(keys);
    securityEvent('login_fallido', { ip: req.ip, email: mail });
    throw new HttpError(401, 'Correo o contraseña incorrectos.');
  }
  if (verifiedRequired() && !user.email_verified_at) throw new HttpError(403, 'Verifica tu correo antes de iniciar sesión. Puedes solicitar un nuevo enlace de verificación.');
  clearLoginFailures(keys);
  const mfaEnabled = Boolean(get('SELECT enabled_at FROM user_mfa WHERE user_id=?', user.id)?.enabled_at);
  if (isPlatformAdmin(user) || mfaEnabled) {
    const mfaToken = newToken();
    insert('mfa_login_tokens', { token_hash: hashToken(mfaToken), user_id: user.id, expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString() });
    if (isPlatformAdmin(user)) { req.user = user; audit(req, 'platform.login_started'); }
    run("DELETE FROM mfa_login_tokens WHERE used_at IS NOT NULL OR julianday(expires_at)<=julianday('now')");
    return res.json({ mfa_required: true, mfa_token: mfaToken, mfa_setup_required: !mfaEnabled });
  }
  const token = newToken();
  insert('sessions', { token: hashToken(token), token_hash: hashToken(token), user_id: user.id, expires_at: sessionExpiry() });
  recordActivity(user.company_id, 'first_login', { module: 'settings', userId: user.id, dedupeKey: `first_login:${user.id}` });
  res.json({ token, ...sessionPayload(user.id, false, true) });
}));

const mfaFailures = new Map();
function assertMfaAllowed(userId) {
  const now = Date.now(); const hits = (mfaFailures.get(userId) || []).filter((at) => now - at < LOGIN_WINDOW_MS);
  mfaFailures.set(userId, hits);
  if (hits.length >= LOGIN_MAX_FAILURES) throw new HttpError(429, 'Demasiados códigos incorrectos. Intenta de nuevo en 10 minutos.');
}
function failMfa(userId) {
  const now = Date.now(); const hits = (mfaFailures.get(userId) || []).filter((at) => now - at < LOGIN_WINDOW_MS);
  hits.push(now); mfaFailures.set(userId, hits);
  if (hits.length >= LOGIN_MAX_FAILURES) throw new HttpError(429, 'Demasiados códigos incorrectos. Intenta de nuevo en 10 minutos.');
}
function completeMfaLogin(req, userId) {
  const token = newToken();
  const configured = get('SELECT enabled_at FROM user_mfa WHERE user_id=?', userId)?.enabled_at;
  insert('sessions', { token: hashToken(token), token_hash: hashToken(token), user_id: userId, expires_at: sessionExpiry(), mfa_verified_at: configured ? new Date().toISOString() : null });
  req.user = get('SELECT id, email FROM users WHERE id=?', userId);
  const companyId = get('SELECT company_id FROM users WHERE id=?', userId)?.company_id;
  recordActivity(companyId, 'first_login', { module: 'settings', userId, dedupeKey: `first_login:${userId}` });
  if (isPlatformAdmin(req.user)) audit(req, 'platform.login_verified');
  return { token, ...sessionPayload(userId, Boolean(configured), true) };
}

auth.post('/login/mfa', h(async (req, res) => {
  limit(`mfa-ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`, 20, 10 * 60 * 1000, res);
  const rawToken = String(req.body?.mfa_token || '');
  const pending = rawToken && get("SELECT * FROM mfa_login_tokens WHERE token_hash=? AND used_at IS NULL AND julianday(expires_at)>julianday('now')", hashToken(rawToken));
  if (!pending) throw new HttpError(401, 'El paso de verificación venció. Inicia sesión nuevamente.');
  assertMfaAllowed(pending.user_id);
  const record = get('SELECT * FROM user_mfa WHERE user_id=? AND enabled_at IS NOT NULL', pending.user_id);
  const code = String(req.body?.code || '');
  let accepted = false;
  if (record) {
    const step = verifyTotp(decryptSecret(record.secret_enc), code, record.last_used_step);
    if (step !== null) { run('UPDATE user_mfa SET last_used_step=? WHERE user_id=?', step, pending.user_id); accepted = true; }
    if (!accepted && req.body?.recovery_code) {
      const recovery = get('SELECT id FROM mfa_recovery_codes WHERE user_id=? AND code_hash=? AND used_at IS NULL', pending.user_id, hashToken(String(req.body.recovery_code).replace(/-/g, '').toUpperCase()));
      if (recovery) { run("UPDATE mfa_recovery_codes SET used_at=datetime('now') WHERE id=?", recovery.id); accepted = true; }
    }
    if (!accepted) { failMfa(pending.user_id); throw new HttpError(401, 'El código no es válido o ya fue utilizado.'); }
  } else if (isPlatformAdmin(get('SELECT email FROM users WHERE id=?', pending.user_id))) {
    // Sin 2FA aún, el token de un solo uso solo habilita una sesión para configurar MFA.
    accepted = true;
  }
  if (!accepted) { failMfa(pending.user_id); throw new HttpError(401, 'La verificación 2FA no está configurada correctamente.'); }
  run("UPDATE mfa_login_tokens SET used_at=datetime('now') WHERE token_hash=? AND used_at IS NULL", hashToken(rawToken));
  if (get('SELECT changes() AS n').n !== 1) throw new HttpError(401, 'El paso de verificación ya fue utilizado.');
  mfaFailures.delete(pending.user_id);
  res.json(completeMfaLogin(req, pending.user_id));
}));

function base32(bytes) {
  let bits = 0; let value = 0; let output = '';
  for (const byte of bytes) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { output += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) output += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[(value << (5 - bits)) & 31];
  return output;
}
function recoveryCodes(userId) {
  run('DELETE FROM mfa_recovery_codes WHERE user_id=?', userId);
  return Array.from({ length: 8 }, () => {
    const code = crypto.randomBytes(6).toString('hex').toUpperCase();
    insert('mfa_recovery_codes', { user_id: userId, code_hash: hashToken(code) });
    return code;
  });
}
auth.post('/mfa/setup', requireAuth, h(async (req, res) => {
  if (get('SELECT enabled_at FROM user_mfa WHERE user_id=?', req.user.id)?.enabled_at) throw new HttpError(400, 'La verificación 2FA ya está activada.');
  const secret = base32(crypto.randomBytes(20));
  run('INSERT INTO user_mfa(user_id,secret_enc,enabled_at,last_used_step) VALUES(?,?,NULL,NULL) ON CONFLICT(user_id) DO UPDATE SET secret_enc=excluded.secret_enc, enabled_at=NULL, last_used_step=NULL', req.user.id, encryptSecret(secret));
  const issuer = 'CUÁDRATE'; const label = `${issuer}:${req.user.email}`;
  const otpauth_uri = `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  const qr_data_url = await QRCode.toDataURL(otpauth_uri, { errorCorrectionLevel: 'M', margin: 1, width: 220 });
  res.json({ secret, otpauth_uri, qr_data_url });
}));
auth.post('/mfa/enable', requireAuth, h((req, res) => {
  assertMfaAllowed(req.user.id);
  const setup = get('SELECT * FROM user_mfa WHERE user_id=? AND enabled_at IS NULL', req.user.id);
  if (!setup) throw new HttpError(400, 'Inicia la configuración de 2FA primero.');
  const step = verifyTotp(decryptSecret(setup.secret_enc), req.body?.code, setup.last_used_step);
  if (step === null) { failMfa(req.user.id); throw new HttpError(400, 'El código 2FA no es válido.'); }
  run("UPDATE user_mfa SET enabled_at=datetime('now'), last_used_step=? WHERE user_id=?", step, req.user.id);
  mfaFailures.delete(req.user.id);
  run('UPDATE sessions SET mfa_verified_at=? WHERE token_hash=?', new Date().toISOString(), hashToken(req.token));
  const codes = recoveryCodes(req.user.id);
  if (isPlatformAdmin(req.user)) audit(req, 'platform.mfa_enabled');
  res.json({ recovery_codes: codes });
}));
auth.post('/mfa/verify', requireAuth, h((req, res) => {
  assertMfaAllowed(req.user.id);
  const record = get('SELECT * FROM user_mfa WHERE user_id=? AND enabled_at IS NOT NULL', req.user.id);
  if (!record) throw new HttpError(400, 'La verificación 2FA no está activada.');
  let step = verifyTotp(decryptSecret(record.secret_enc), req.body?.code, record.last_used_step);
  if (step === null && req.body?.recovery_code) {
    const recovery = get('SELECT id FROM mfa_recovery_codes WHERE user_id=? AND code_hash=? AND used_at IS NULL', req.user.id, hashToken(String(req.body.recovery_code).replace(/-/g, '').toUpperCase()));
    if (recovery) run("UPDATE mfa_recovery_codes SET used_at=datetime('now') WHERE id=?", recovery.id);
    else { failMfa(req.user.id); throw new HttpError(401, 'El código 2FA o de recuperación no es válido.'); }
  } else if (step === null) { failMfa(req.user.id); throw new HttpError(401, 'El código 2FA no es válido o ya fue utilizado.'); }
  if (step !== null) run('UPDATE user_mfa SET last_used_step=? WHERE user_id=?', step, req.user.id);
  mfaFailures.delete(req.user.id);
  run('UPDATE sessions SET mfa_verified_at=? WHERE token_hash=?', new Date().toISOString(), hashToken(req.token));
  if (isPlatformAdmin(req.user)) audit(req, 'platform.mfa_verified');
  res.json({ ok: true });
}));
auth.post('/mfa/disable', requireAuth, h(async (req, res) => {
  assertMfaAllowed(req.user.id);
  const user = get('SELECT * FROM users WHERE id=?', req.user.id);
  if (!(await verifyPassword(String(req.body?.password || ''), user.password_hash))) throw new HttpError(401, 'La contraseña no es correcta.');
  const record = get('SELECT * FROM user_mfa WHERE user_id=? AND enabled_at IS NOT NULL', req.user.id);
  if (!record || verifyTotp(decryptSecret(record.secret_enc), req.body?.code, record.last_used_step) === null) { failMfa(req.user.id); throw new HttpError(401, 'El código 2FA no es válido.'); }
  if (isPlatformAdmin(user)) throw new HttpError(403, 'El superadministrador debe mantener 2FA activada.');
  run('DELETE FROM user_mfa WHERE user_id=?', req.user.id);
  run('DELETE FROM mfa_recovery_codes WHERE user_id=?', req.user.id);
  res.json({ ok: true });
}));

export function requireAuth(req, _res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const tokenHash = token && hashToken(token);
  const s = tokenHash && get('SELECT user_id, expires_at, mfa_verified_at FROM sessions WHERE token_hash=?', tokenHash);
  if (!s) return next(new HttpError(401, 'Sesión no válida. Inicia sesión nuevamente.'));
  const storedExpiry = Date.parse(s.expires_at);
  if (s.expires_at && (!Number.isFinite(storedExpiry) || storedExpiry <= Date.now())) {
    run('DELETE FROM sessions WHERE token_hash=?', tokenHash);
    return next(new HttpError(401, 'La sesión ha vencido. Inicia sesión nuevamente.'));
  }
  const user = get('SELECT id, name, email, role, company_id, active, profile_id FROM users WHERE id=?', s.user_id);
  if (!user?.active) return next(new HttpError(401, 'Usuario inactivo.'));
  if (!Number.isFinite(storedExpiry) || storedExpiry - Date.now() < SESSION_TTL_MS - SESSION_RENEW_AFTER_MS) {
    // La sesión puede vencer hasta SESSION_RENEW_MINUTES antes de lo que vencía renovándola en cada petición.
    run('UPDATE sessions SET expires_at=? WHERE token_hash=?', sessionExpiry(), tokenHash);
  }
  req.user = user;
  req.cid = user.company_id;
  req.token = token;
  req.mfaVerified = Boolean(s.mfa_verified_at);
  const isMfaRoute = req.path.startsWith('/mfa/') || req.path.startsWith('/auth/mfa/');
  if (isPlatformAdmin(user) && !req.mfaVerified && !isMfaRoute) return next(new HttpError(403, 'Completa la configuración o verificación 2FA para continuar.'));
  next();
}

export function requireAdmin(req, _res, next) {
  if (req.user.role !== 'admin') return next(new HttpError(403, 'Solo un administrador puede realizar esta acción.'));
  next();
}

auth.get('/me', requireAuth, h((req, res) => {
  const payload = sessionPayload(req.user.id, false, true);
  payload.user.platform_admin = isPlatformAdmin(req.user);
  payload.user.mfa_enabled = Boolean(get('SELECT enabled_at FROM user_mfa WHERE user_id=?', req.user.id)?.enabled_at);
  payload.user.mfa_verified = req.mfaVerified;
  return res.json(payload);
}));

auth.put('/profile', requireAuth, h((req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
  run('UPDATE users SET name=? WHERE id=?', name, req.user.id);
  res.json({ name });
}));

auth.post('/change-password', requireAuth, h(async (req, res) => {
  limit(`change-password:${req.user.id}`, 5, 10 * 60 * 1000, res);
  const user = get('SELECT id,email,name,password_hash FROM users WHERE id=?', req.user.id);
  if (!(await verifyPassword(String(req.body?.current_password || ''), user.password_hash))) throw new HttpError(401, 'La contraseña actual no es correcta.');
  assertPasswordPolicy(req.body?.new_password, user.email, user.name);
  const passwordHash = await hashPassword(req.body.new_password);
  tx(() => {
    run('UPDATE users SET password_hash=? WHERE id=?', passwordHash, user.id);
    run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', user.id, hashToken(req.token));
  });
  res.json({ ok: true, message: 'Tu contraseña se actualizó correctamente.' });
}));

auth.post('/sessions/close-others', requireAuth, h((req, res) => {
  run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', req.user.id, hashToken(req.token));
  res.json({ ok: true });
}));

auth.post('/logout', requireAuth, h((req, res) => {
  run('DELETE FROM sessions WHERE token_hash=?', hashToken(req.token));
  res.json({ ok: true });
}));

auth.post('/forgot-password', h((req, res) => {
  const mail = String(req.body?.email || '').trim().toLowerCase();
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  limit(`forgot-ip:${ip}`, 10, 60 * 60 * 1000, res);
  if (mail) limit(`forgot-email:${mail}`, 3, 60 * 60 * 1000, res);
  const user = mail && get('SELECT id, email FROM users WHERE email=? AND active=1', mail);
  if (user) {
    const token = newToken();
    insert('password_resets', { user_id: user.id, token_hash: hashToken(token), expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() });
    const url = `${String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '')}/restablecer?token=${encodeURIComponent(token)}`;
    sendInBackground({ to: user.email, subject: 'Restablece tu contraseña de CUÁDRATE', template: {
      preheader: 'Crea una contraseña nueva para tu cuenta de CUÁDRATE.',
      title: 'Restablece tu contraseña',
      paragraphs: ['Recibimos una solicitud para restablecer la contraseña de tu cuenta de CUÁDRATE.'],
      button: { label: 'Crear una contraseña nueva', url },
      note: 'Este enlace vence en 1 hora y solo puede usarse una vez. Si no fuiste tú, ignora este correo: tu contraseña actual seguirá funcionando.' } });
  }
  res.json({ ok: true, message: 'Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.' });
}));

auth.post('/reset-password', h(async (req, res) => {
  limit(`reset-ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`, 10, 60 * 60 * 1000, res);
  const { token, password } = req.body || {};
  if (!token || String(password || '').length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres.');
  const reset = get("SELECT r.id, r.user_id, u.email, u.name FROM password_resets r JOIN users u ON u.id=r.user_id WHERE r.token_hash=? AND r.used_at IS NULL AND julianday(r.expires_at) > julianday('now')", hashToken(token));
  if (!reset) throw new HttpError(400, 'El enlace no es válido o venció. Solicita uno nuevo.');
  if (String(password).toLowerCase() === reset.email.toLowerCase() || String(password).toLowerCase() === reset.name.trim().toLowerCase()) throw new HttpError(400, 'La contraseña debe ser distinta del correo y del nombre.');
  const passwordHash = await hashPassword(password);
  tx(() => {
    run('UPDATE users SET password_hash=? WHERE id=?', passwordHash, reset.user_id);
    run("UPDATE password_resets SET used_at=datetime('now') WHERE id=?", reset.id);
    run('DELETE FROM sessions WHERE user_id=?', reset.user_id);
  });
  clearLoginFailures([`email:${reset.email}`]);
  res.json({ ok: true, message: 'Tu contraseña se actualizó correctamente.' });
}));

auth.get('/verify-email', h((req, res) => {
  const token = String(req.query.token || '');
  const user = token && get("SELECT id FROM users WHERE email_verification_token_hash=? AND julianday(email_verification_expires_at) > julianday('now')", hashToken(token));
  if (!user) throw new HttpError(400, 'El enlace de verificación no es válido o venció.');
  run("UPDATE users SET email_verified_at=datetime('now'), email_verification_token_hash=NULL, email_verification_expires_at=NULL WHERE id=?", user.id);
  res.json({ ok: true, message: 'Tu correo quedó verificado.' });
}));

auth.post('/resend-verification', h((req, res) => {
  const mail = String(req.body?.email || '').trim().toLowerCase();
  limit(`verify-ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`, 5, 60 * 60 * 1000, res);
  if (mail) limit(`verify-email:${mail}`, 3, 60 * 60 * 1000, res);
  const user = mail && get('SELECT id, email, email_verified_at FROM users WHERE email=? AND active=1', mail);
  if (user && !user.email_verified_at) issueVerification(user.id, user.email);
  res.json({ ok: true, message: 'Si la cuenta necesita verificación, recibirás un nuevo enlace.' });
}));
