import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-security-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { isValidRnc, isValidCedula } = await import('../src/dgii.js');

async function request(url, method = 'GET', body, token, ip = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: ip }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, headers: this.headers, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('C-1 limita intentos, expira y renueva sesiones, y valida B01 con datos de prueba', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const registered = await request('/auth/register', 'POST', {
    name: 'Admin', email: 'security@test.local', password: 'Strong-secret-123', company_name: 'Seguridad test', accept_terms: true, demo: true,
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const userId = registered.data.user.id;
  const companyId = registered.data.user.company_id;

  const testRnc = '131000002';
  assert.equal(isValidRnc(testRnc), true, testRnc);
  const fiscalClientId = insert('contacts', { company_id: companyId, name: 'Cliente fiscal de prueba', id_type: 'RNC', identification: testRnc, is_client: 1, is_provider: 0 });
  const fiscalClient = { id: fiscalClientId };
  const b01 = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B01'", companyId);
  const service = get("SELECT id, price FROM items WHERE company_id=? AND reference='SRV-HR'", companyId);
  const invoice = await request('/sales/invoice', 'POST', {
    contact_id: fiscalClient.id, template_id: b01.id,
    lines: [{ item_id: service.id, quantity: 1, price: service.price }],
  }, registered.data.token);
  assert.equal(invoice.status, 201, JSON.stringify(invoice.data));
  assert.ok(invoice.data.number.startsWith('B01'));

  for (let i = 0; i < 3; i++) assert.equal((await request('/auth/login', 'POST', { email: 'security@test.local', password: 'wrong' }, null, '198.51.100.1')).status, 401);
  const success = await request('/auth/login', 'POST', { email: 'security@test.local', password: 'Strong-secret-123' }, null, '198.51.100.1');
  assert.equal(success.status, 200);
  for (let i = 0; i < 5; i++) {
    const failed = await request('/auth/login', 'POST', { email: 'security@test.local', password: 'wrong' }, null, '198.51.100.1');
    assert.equal(failed.status, 401, JSON.stringify(failed.data));
  }
  const limited = await request('/auth/login', 'POST', { email: 'security@test.local', password: 'wrong' }, null, '198.51.100.1');
  assert.equal(limited.status, 429);
  assert.match(limited.data.error, /Demasiados intentos\. Intenta de nuevo en \d+ minutos\./);
  assert.ok(Number(limited.headers['Retry-After']) > 0);

  const ip = '198.51.100.2';
  for (let i = 0; i < 5; i++) assert.equal((await request('/auth/login', 'POST', { email: `missing-${i}@test.local`, password: 'wrong' }, null, ip)).status, 401);
  const ipLimited = await request('/auth/login', 'POST', { email: 'another-missing@test.local', password: 'wrong' }, null, ip);
  assert.equal(ipLimited.status, 429);

  const session = get('SELECT token_hash FROM sessions WHERE token_hash=?', hashToken(registered.data.token));
  assert.ok(session);
  run('UPDATE sessions SET expires_at=? WHERE token_hash=?', new Date(Date.now() - 1000).toISOString(), hashToken(registered.data.token));
  const expired = await request('/auth/me', 'GET', null, registered.data.token);
  assert.equal(expired.status, 401);

  const legacyToken = 'legacy-session-without-expiry';
  insert('sessions', { token: hashToken(legacyToken), token_hash: hashToken(legacyToken), user_id: userId });
  const legacy = await request('/auth/me', 'GET', null, legacyToken);
  assert.equal(legacy.status, 200, JSON.stringify(legacy.data));
  const renewed = get('SELECT expires_at FROM sessions WHERE token_hash=?', hashToken(legacyToken));
  assert.ok(Date.parse(renewed.expires_at) > Date.now());
});
