import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-platform-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.PLATFORM_ADMIN_EMAILS = 'root@example.test';
process.env.MFA_ENCRYPTION_KEY = 'test-platform-mfa-key-strong';
const { app } = await import('../src/index.js');
const { get, all, insert } = await import('../src/db.js');

function request(method, url, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(name, value) { this.headers[name] = value; }, getHeader(name) { return this.headers[name]; }, removeHeader(name) { delete this.headers[name]; }, writeHead(status, h) { this.statusCode = status; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { resolve({ status: this.statusCode, headers: this.headers, data: JSON.parse(String(chunk || '{}')) }); } });
    app.handle(req, res, reject);
  });
}
function base32Decode(secret) {
  let bits = 0; let value = 0; const bytes = [];
  for (const char of secret) { value = (value << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char); bits += 5; if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(bytes);
}
function codeFor(secret, step = Math.floor(Date.now() / 30000)) {
  const input = Buffer.alloc(8); input.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac('sha1', base32Decode(secret)).update(input).digest(); const offset = digest.at(-1) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}
const bearer = (token) => token;

test('P2: 2FA obligatoria de plataforma, auditoría y tickets aislados por empresa', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const customerA = await request('POST', '/auth/register', { name: 'Ana', email: 'ana@example.test', password: 'Strong-pass-22', company_name: 'Empresa A', accept_terms: true });
  const customerB = await request('POST', '/auth/register', { name: 'Beto', email: 'beto@example.test', password: 'Strong-pass-22', company_name: 'Empresa B', accept_terms: true });
  assert.equal(customerA.status, 201); assert.equal(customerB.status, 201);
  assert.equal((await request('POST', '/auth/register', { name: 'Root', email: 'root@example.test', password: 'Strong-pass-22', company_name: 'Plataforma', accept_terms: true })).status, 403, 'la cuenta de plataforma no se reclama por registro público');
  delete process.env.PLATFORM_ADMIN_EMAILS;
  const admin = await request('POST', '/auth/register', { name: 'Root', email: 'root@example.test', password: 'Strong-pass-22', company_name: 'Plataforma', accept_terms: true });
  assert.equal(admin.status, 201);
  process.env.PLATFORM_ADMIN_EMAILS = 'root@example.test';
  const contactA = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', customerA.data.user.company_id);
  insert('sales_docs', { company_id: customerA.data.user.company_id, doc_type: 'invoice', number: 'NEGOCIO-MARCADOR-PRIVADO', contact_id: contactA.id, date: '2026-10-15', status: 'open', total: 50000 });
  const ordinary = await request('GET', '/platform/audit', undefined, customerA.data.token);
  assert.equal(ordinary.status, 403);
  const login = await request('POST', '/auth/login', { email: 'root@example.test', password: 'Strong-pass-22' });
  assert.equal(login.data.mfa_required, true); assert.equal(login.data.mfa_setup_required, true);
  const firstStep = await request('POST', '/auth/login/mfa', { mfa_token: login.data.mfa_token });
  assert.equal(firstStep.status, 200);
  assert.equal((await request('GET', '/platform/audit', undefined, firstStep.data.token)).status, 403);
  assert.equal((await request('GET', `/platform/companies/${customerA.data.user.company_id}/audit-log`, undefined, firstStep.data.token)).status, 403);
  assert.equal((await request('GET', '/platform/audit-chain/verify', undefined, firstStep.data.token)).status, 403);
  assert.equal((await request('GET', '/support/tickets', undefined, firstStep.data.token)).status, 403, 'sesión provisional limitada a configuración MFA');
  const setup = await request('POST', '/auth/mfa/setup', {}, firstStep.data.token);
  assert.equal(setup.status, 200, JSON.stringify(setup.data));
  assert.match(setup.data.otpauth_uri, /^otpauth:\/\/totp\//);
  const valid = codeFor(setup.data.secret);
  assert.equal((await request('POST', '/auth/mfa/enable', { code: '000000' }, firstStep.data.token)).status, 400);
  const enabled = await request('POST', '/auth/mfa/enable', { code: valid }, firstStep.data.token);
  assert.equal(enabled.status, 200); assert.equal(enabled.data.recovery_codes.length, 8);
  const reused = await request('POST', '/auth/mfa/verify', { code: valid }, firstStep.data.token);
  assert.equal(reused.status, 401, 'TOTP del mismo paso no se reutiliza');

  const step2 = Math.floor(Date.now() / 30000) - 2;
  assert.equal((await request('POST', '/auth/mfa/verify', { code: codeFor(setup.data.secret, step2) }, firstStep.data.token)).status, 401, 'código fuera de ventana');
  const clock = Date.now;
  const firstSlot = Math.floor(clock() / 30000) * 30000;
  Date.now = () => firstSlot + 31_000;
  const newLogin = await request('POST', '/auth/login', { email: 'root@example.test', password: 'Strong-pass-22' });
  const wrong = await request('POST', '/auth/login/mfa', { mfa_token: newLogin.data.mfa_token, code: '000000' });
  assert.equal(wrong.status, 401);
  const passed = await request('POST', '/auth/login/mfa', { mfa_token: newLogin.data.mfa_token, code: codeFor(setup.data.secret) });
  assert.equal(passed.status, 200);
  assert.equal((await request('GET', `/platform/companies/${customerA.data.user.company_id}/audit-log`, undefined, customerA.data.token)).status, 403);
  const { auditLog } = await import('../src/audit-log.js');
  const { tx } = await import('../src/db.js');
  tx(() => auditLog(customerA.data.user.company_id, { action: 'test-one', entity: 'test', after: { n: 1 } }));
  tx(() => auditLog(customerA.data.user.company_id, { action: 'test-two', entity: 'test', after: { n: 2 } }));
  const page = await request('GET', `/platform/companies/${customerA.data.user.company_id}/audit-log?limit=1`, undefined, passed.data.token);
  assert.equal(page.status, 200); assert.equal(page.data.rows.length, 1); assert.equal(page.data.next_before_id, page.data.rows[0].id);
  const verify = await request('GET', '/platform/audit-chain/verify', undefined, passed.data.token);
  assert.equal(verify.status, 200); assert.equal(verify.data.ok, true);
  assert.ok(all("SELECT id FROM platform_audit WHERE action='platform.audit_chain.verified'").length > 0);
  assert.equal((await request('GET', '/platform/audit', undefined, passed.data.token)).status, 200);
  const audit = await request('GET', '/platform/audit', undefined, passed.data.token);
  assert.ok(audit.data.entries.some((entry) => entry.action === 'platform.mfa_enabled'));
  assert.doesNotMatch(JSON.stringify(audit.data), /NEGOCIO-MARCADOR-PRIVADO/);

  const ticketA = await request('POST', '/support/tickets', { subject: 'Ayuda A', category: 'general', message: 'Marcador soporte A' }, customerA.data.token);
  const ticketB = await request('POST', '/support/tickets', { subject: 'Ayuda B', message: 'Marcador soporte B' }, customerB.data.token);
  assert.equal(ticketA.status, 201); assert.equal(ticketB.status, 201);
  assert.equal((await request('GET', `/support/tickets/${ticketA.data.ticket.id}`, undefined, customerB.data.token)).status, 404);
  assert.equal((await request('POST', `/support/tickets/${ticketA.data.ticket.id}/messages`, { body: 'No autorizado' }, customerB.data.token)).status, 404);
  const platformTickets = await request('GET', '/platform/support/tickets', undefined, passed.data.token);
  assert.equal(platformTickets.status, 200);
  assert.ok(platformTickets.data.tickets.some((ticket) => ticket.id === ticketA.data.ticket.id));
  assert.doesNotMatch(JSON.stringify(platformTickets.data), /NEGOCIO-MARCADOR-PRIVADO/);
  const reply = await request('POST', `/platform/support/tickets/${ticketA.data.ticket.id}/messages`, { body: 'Respuesta plataforma' }, passed.data.token);
  assert.equal(reply.status, 201);
  assert.ok(all('SELECT id FROM support_messages WHERE ticket_id=?', ticketA.data.ticket.id).length === 2);
  const reusedLoginToken = await request('POST', '/auth/login/mfa', { mfa_token: newLogin.data.mfa_token, code: codeFor(setup.data.secret) });
  assert.equal(reusedLoginToken.status, 401);
  for (let i = 0; i < 18; i += 1) assert.equal((await request('POST', `/support/tickets/${ticketA.data.ticket.id}/messages`, { body: 'Seguimiento breve' }, customerA.data.token)).status, 201);
  assert.equal((await request('POST', `/support/tickets/${ticketA.data.ticket.id}/messages`, { body: 'Límite excedido' }, customerA.data.token)).status, 429);
  const recoveryLogin = await request('POST', '/auth/login', { email: 'root@example.test', password: 'Strong-pass-22' });
  const recoveryCode = enabled.data.recovery_codes[0];
  const recoveryPassed = await request('POST', '/auth/login/mfa', { mfa_token: recoveryLogin.data.mfa_token, recovery_code: recoveryCode });
  assert.equal(recoveryPassed.status, 200);
  const secondRecoveryLogin = await request('POST', '/auth/login', { email: 'root@example.test', password: 'Strong-pass-22' });
  assert.equal((await request('POST', '/auth/login/mfa', { mfa_token: secondRecoveryLogin.data.mfa_token, recovery_code: recoveryCode })).status, 401, 'código de recuperación de un solo uso');
  const expiringLogin = await request('POST', '/auth/login', { email: 'root@example.test', password: 'Strong-pass-22' });
  const { run } = await import('../src/db.js');
  const { hashToken } = await import('../src/lib.js');
  run("UPDATE mfa_login_tokens SET expires_at=datetime('now','-1 minute') WHERE token_hash=?", hashToken(expiringLogin.data.mfa_token));
  assert.equal((await request('POST', '/auth/login/mfa', { mfa_token: expiringLogin.data.mfa_token, code: codeFor(setup.data.secret) })).status, 401, 'token temporal vencido');
  const customerSetup = await request('POST', '/auth/mfa/setup', {}, customerA.data.token);
  assert.equal((await request('POST', '/auth/mfa/enable', { code: codeFor(customerSetup.data.secret) }, customerA.data.token)).status, 200);
  Date.now = () => firstSlot + 61_000;
  const customerLogin = await request('POST', '/auth/login', { email: 'ana@example.test', password: 'Strong-pass-22' });
  assert.equal(customerLogin.data.mfa_required, true, 'el 2FA voluntario se exige en el login');
  assert.equal((await request('POST', '/auth/login/mfa', { mfa_token: customerLogin.data.mfa_token, code: codeFor(customerSetup.data.secret) })).status, 200);
  assert.ok(get('SELECT COUNT(*) AS count FROM platform_audit').count >= 3);
  Date.now = clock;
});
