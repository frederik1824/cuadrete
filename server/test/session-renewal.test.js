import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-session-renewal-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.SESSION_RENEW_MINUTES = '5';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { SESSION_RENEW_AFTER_MS, sessionRenewAfterMs } = await import('../src/routes/auth.js');

function request(url, method = 'GET', body, token) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('renovación espaciada conserva vencimiento, compatibilidad y seguridad', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(SESSION_RENEW_AFTER_MS, 5 * 60 * 1000);
  for (const invalid of ['texto', '0', '-1', '1.5']) assert.equal(sessionRenewAfterMs(invalid), 5 * 60 * 1000);
  assert.equal(sessionRenewAfterMs('7'), 7 * 60 * 1000);

  const registered = await request('/auth/register', 'POST', { name: 'Admin', email: 'renewal@test.local', password: 'Strong-secret-123', company_name: 'Renovación test', accept_terms: true });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const token = registered.data.token;
  const tokenHash = hashToken(token);
  run('CREATE TABLE renewal_updates (n INTEGER NOT NULL)');
  run('INSERT INTO renewal_updates VALUES (0)');
  run('CREATE TRIGGER count_session_updates AFTER UPDATE ON sessions BEGIN UPDATE renewal_updates SET n=n+1; END');
  for (let i = 0; i < 100; i++) assert.equal((await request('/auth/me', 'GET', undefined, token)).status, 200);
  assert.equal(get('SELECT n FROM renewal_updates').n, 0, 'sesión recién creada no escribe al consultarse');

  const oldRenewal = Date.now() + 12 * 60 * 60 * 1000 - SESSION_RENEW_AFTER_MS - 60_000;
  run('UPDATE sessions SET expires_at=? WHERE token_hash=?', new Date(oldRenewal).toISOString(), tokenHash);
  run('UPDATE renewal_updates SET n=0');
  const response = await request('/auth/me', 'GET', undefined, token);
  assert.equal(response.status, 200);
  const renewedExpiry = Date.parse(get('SELECT expires_at FROM sessions WHERE token_hash=?', tokenHash).expires_at);
  assert.ok(Math.abs(renewedExpiry - (Date.now() + 12 * 60 * 60 * 1000)) < 3000);
  assert.equal(get('SELECT n FROM renewal_updates').n, 1);
  for (let i = 0; i < 4; i++) assert.equal((await request('/auth/me', 'GET', undefined, token)).status, 200);
  assert.equal(get('SELECT n FROM renewal_updates').n, 1, 'no nueva escritura dentro del intervalo');

  const userId = registered.data.user.id;
  const legacyToken = 'legacy-null-expiry';
  insert('sessions', { token: hashToken(legacyToken), token_hash: hashToken(legacyToken), user_id: userId });
  assert.equal((await request('/auth/me', 'GET', undefined, legacyToken)).status, 200);
  assert.ok(Date.parse(get('SELECT expires_at FROM sessions WHERE token_hash=?', hashToken(legacyToken)).expires_at) > Date.now());
  const invalidToken = 'legacy-invalid-expiry';
  insert('sessions', { token: hashToken(invalidToken), token_hash: hashToken(invalidToken), user_id: userId, expires_at: 'not-a-date' });
  const invalidExpiry = await request('/auth/me', 'GET', undefined, invalidToken);
  assert.equal(invalidExpiry.status, 401);
  assert.equal(invalidExpiry.data.error, 'La sesión ha vencido. Inicia sesión nuevamente.');
  assert.equal(get('SELECT 1 FROM sessions WHERE token_hash=?', hashToken(invalidToken)), undefined);

  const expiredToken = 'expired-session';
  insert('sessions', { token: hashToken(expiredToken), token_hash: hashToken(expiredToken), user_id: userId, expires_at: new Date(Date.now() - 1000).toISOString() });
  const expired = await request('/auth/me', 'GET', undefined, expiredToken);
  assert.equal(expired.status, 401);
  assert.equal(expired.data.error, 'La sesión ha vencido. Inicia sesión nuevamente.');
  assert.equal(get('SELECT 1 FROM sessions WHERE token_hash=?', hashToken(expiredToken)), undefined);

  run('UPDATE users SET active=0 WHERE id=?', userId);
  assert.equal((await request('/auth/me', 'GET', undefined, token)).status, 401, 'desactivar usuario surte efecto sin renovar');
  run('UPDATE users SET active=1 WHERE id=?', userId);

  process.env.PLATFORM_ADMIN_EMAILS = 'platform-renewal@test.local';
  const superId = insert('users', { company_id: registered.data.user.company_id, name: 'Super', email: 'platform-renewal@test.local', password_hash: 'x', role: 'admin', active: 1 });
  const plainToken = 'super-plain-session';
  insert('sessions', { token: hashToken(plainToken), token_hash: hashToken(plainToken), user_id: superId, expires_at: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString() });
  assert.equal((await request('/auth/me', 'GET', undefined, plainToken)).status, 403);
  const verifiedToken = 'super-verified-session';
  const verifiedAt = new Date().toISOString();
  insert('sessions', { token: hashToken(verifiedToken), token_hash: hashToken(verifiedToken), user_id: superId, expires_at: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(), mfa_verified_at: verifiedAt });
  assert.equal((await request('/auth/me', 'GET', undefined, verifiedToken)).status, 200);
  assert.equal(get('SELECT mfa_verified_at FROM sessions WHERE token_hash=?', hashToken(verifiedToken)).mfa_verified_at, verifiedAt);
  delete process.env.PLATFORM_ADMIN_EMAILS;

  // Perfil y permisos se consultan en cada petición; el conjunto de permisos actualizado es visible inmediatamente.
  const profiles = all('SELECT id, name, permissions FROM role_profiles WHERE company_id=?', registered.data.user.company_id);
  const seller = profiles.find((profile) => profile.name === 'Vendedor');
  const userToken = 'profile-revocation-session';
  const profileUser = insert('users', { company_id: registered.data.user.company_id, name: 'Seller', email: 'seller-renewal@test.local', password_hash: 'x', role: 'user', profile_id: seller.id });
  insert('sessions', { token: hashToken(userToken), token_hash: hashToken(userToken), user_id: profileUser, expires_at: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString() });
  assert.equal((await request('/auth/me', 'GET', undefined, userToken)).data.user.permissions.sales, 'write');
  run("UPDATE role_profiles SET permissions=? WHERE id=?", JSON.stringify({ sales: 'none' }), seller.id);
  assert.equal((await request('/auth/me', 'GET', undefined, userToken)).data.user.permissions.sales, 'none');
});
