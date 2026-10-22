import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-auth-public-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');
const sent = [];
setPlatformMailTransportForTests(async (_settings, message) => sent.push(message));

function request(method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...headers }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(name, value) { this.headers[name] = value; }, getHeader(name) { return this.headers[name]; }, removeHeader(name) { delete this.headers[name]; }, writeHead(status, h) { this.statusCode = status; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { resolve({ status: this.statusCode, headers: this.headers, data: JSON.parse(String(chunk || '{}')) }); } });
    app.handle(req, res, reject);
  });
}

test('recuperación responde igual y el token se usa una sola vez; el registro protege contraseña y demo', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const weak = await request('POST', '/auth/register', { name: 'Ana', email: 'ana@example.test', password: 'short', company_name: 'Ana', accept_terms: true });
  assert.equal(weak.status, 400);
  assert.equal(app.get('trust proxy'), false);
  const health = await request('GET', '/health', undefined, { origin: 'https://no-autorizado.example' });
  assert.equal(health.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(health.headers['X-Frame-Options'], 'DENY');
  assert.equal(health.headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(health.headers['Access-Control-Allow-Origin'], undefined);
  const created = await request('POST', '/auth/register', { name: 'Ana', email: 'ana@example.test', password: 'Strong-pass-22', company_name: 'Ana', accept_terms: true, demo: true });
  assert.equal(created.status, 201);
  const { get } = await import('../src/db.js');
  const companyId = created.data.user.company_id;
  assert.ok(get('SELECT 1 FROM role_profiles WHERE company_id=? AND is_system=1', companyId));
  assert.ok(get('SELECT 1 FROM accounts WHERE company_id=?', companyId));
  assert.ok(get('SELECT 1 FROM warehouses WHERE company_id=? AND is_default=1', companyId));
  const existing = await request('POST', '/auth/forgot-password', { email: 'ana@example.test' });
  const missing = await request('POST', '/auth/forgot-password', { email: 'missing@example.test' });
  assert.deepEqual(existing.data, missing.data);
  const resetUrl = sent.at(-1).text.match(/https?:\/\/\S+/)[0];
  const token = new URL(resetUrl).searchParams.get('token');
  assert.equal((await request('POST', '/auth/reset-password', { token, password: 'Another-strong-33' })).status, 200);
  assert.equal((await request('POST', '/auth/reset-password', { token, password: 'Third-strong-44' })).status, 400);
  await request('POST', '/auth/forgot-password', { email: 'ana@example.test' });
  const expiredToken = new URL(sent.at(-1).text.match(/https?:\/\/\S+/)[0]).searchParams.get('token');
  const { run } = await import('../src/db.js');
  const { hashToken } = await import('../src/lib.js');
  run("UPDATE password_resets SET expires_at=datetime('now','-1 minute') WHERE token_hash=?", hashToken(expiredToken));
  assert.equal((await request('POST', '/auth/reset-password', { token: expiredToken, password: 'Expired-secret-45' })).status, 400);
  assert.ok(created.data.token);
});

test('la verificación obligatoria bloquea el acceso hasta confirmar el correo', async () => {
  process.env.REQUIRE_EMAIL_VERIFICATION = '1';
  const created = await request('POST', '/auth/register', { name: 'Luis', email: 'luis@example.test', password: 'Strong-pass-22', company_name: 'Luis', accept_terms: true });
  assert.equal(created.status, 201);
  const blocked = await request('POST', '/auth/login', { email: 'luis@example.test', password: 'Strong-pass-22' });
  assert.equal(blocked.status, 403);
  const verifyToken = new URL(sent.at(-1).text.match(/https?:\/\/\S+/)[0]).searchParams.get('token');
  assert.equal((await request('GET', `/auth/verify-email?token=${verifyToken}`)).status, 200);
  assert.equal((await request('POST', '/auth/login', { email: 'luis@example.test', password: 'Strong-pass-22' })).status, 200);
  delete process.env.REQUIRE_EMAIL_VERIFICATION;
});

test('las sesiones se guardan hasheadas: el hash no sirve como credencial y el reseteo cierra las sesiones', async () => {
  delete process.env.REQUIRE_EMAIL_VERIFICATION;
  const { get } = await import('../src/db.js');
  const { hashToken } = await import('../src/lib.js');
  const created = await request('POST', '/auth/register', { name: 'Rosa', email: 'rosa@example.test', password: 'Strong-pass-22', company_name: 'Rosa SRL', accept_terms: true });
  assert.equal(created.status, 201);
  const bearer = (token) => ({ authorization: `Bearer ${token}` });
  assert.equal((await request('GET', '/auth/me', undefined, bearer(created.data.token))).status, 200);

  const stored = get('SELECT token, token_hash FROM sessions WHERE token_hash=?', hashToken(created.data.token));
  assert.notEqual(stored.token, created.data.token, 'el token en claro no se guarda');
  assert.equal((await request('GET', '/auth/me', undefined, bearer(stored.token_hash))).status, 401, 'el hash almacenado no autentica');

  await request('POST', '/auth/forgot-password', { email: 'rosa@example.test' });
  const resetToken = new URL(sent.at(-1).text.match(/https?:\/\/\S+/)[0]).searchParams.get('token');
  assert.equal((await request('POST', '/auth/reset-password', { token: resetToken, password: 'Nueva-clave-55' })).status, 200);
  assert.equal((await request('GET', '/auth/me', undefined, bearer(created.data.token))).status, 401, 'el reseteo cierra las sesiones previas');
  assert.equal((await request('POST', '/auth/login', { email: 'rosa@example.test', password: 'Nueva-clave-55' })).status, 200);
});

test('con verificación obligatoria el registro no entrega sesión; recuperar contraseña tiene límite por correo', async () => {
  process.env.REQUIRE_EMAIL_VERIFICATION = '1';
  try {
    const created = await request('POST', '/auth/register', { name: 'Omar', email: 'omar@example.test', password: 'Strong-pass-22', company_name: 'Omar SRL', accept_terms: true });
    assert.equal(created.status, 201);
    assert.equal(created.data.token, undefined, 'sin sesión hasta verificar');
    assert.equal(created.data.needs_verification, true);
  } finally {
    delete process.env.REQUIRE_EMAIL_VERIFICATION;
  }
  const statuses = [];
  for (let i = 0; i < 4; i += 1) statuses.push((await request('POST', '/auth/forgot-password', { email: 'limite@example.test' })).status);
  assert.deepEqual(statuses, [200, 200, 200, 429]);
});
