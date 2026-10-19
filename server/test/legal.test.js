import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-legal-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
const { app } = await import('../src/index.js');
const { all, get, run } = await import('../src/db.js');
const { purgeCompany } = await import('../src/legal.js');

function request(method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...headers },
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      getHeader(name) { return this.headers[name]; },
      removeHeader(name) { delete this.headers[name]; },
      writeHead(status, values) { this.statusCode = status; Object.assign(this.headers, values || {}); },
      write() {},
      end(chunk) { resolve({ status: this.statusCode, headers: this.headers, data: JSON.parse(String(chunk || '{}')) }); },
    });
    app.handle(req, res, reject);
  });
}

const register = async (name, email) => request('POST', '/auth/register', {
  name,
  email,
  password: 'Legal-secret-123',
  company_name: name,
  accept_terms: true,
  demo: false,
});

test('documentos, consentimiento, exportación y cierre de cuenta se aíslan por empresa', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const listing = await request('GET', '/public/legal');
  assert.equal(listing.status, 200);
  assert.ok(listing.data.some((doc) => doc.slug === 'terminos' && doc.draft));
  const missingConsent = await request('POST', '/auth/register', {
    name: 'Sin aceptación',
    email: 'sin-aceptacion@test.local',
    password: 'Legal-secret-123',
    company_name: 'Sin aceptación',
  });
  assert.equal(missingConsent.status, 400);
  const malicious = await request('GET', '/public/legal/%2e%2e%2fsecret');
  assert.equal(malicious.status, 404);

  const first = await register('Legal A', 'legal-a@test.local');
  const second = await register('Legal B', 'legal-b@test.local');
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  const tokenA = first.data.token;
  const authHeader = { authorization: `Bearer ${tokenA}` };
  assert.equal(all('SELECT id FROM legal_acceptances WHERE company_id=?', first.data.user.company_id).length, 3);
  assert.deepEqual((await request('GET', '/legal/status', undefined, authHeader)).data.pending, []);
  run("UPDATE legal_acceptances SET version='anterior' WHERE user_id=? AND slug='terminos'", first.data.user.id);
  const pending = await request('GET', '/legal/status', undefined, authHeader);
  assert.equal(pending.data.pending.length, 1);
  const accepted = await request('POST', '/legal/accept', { slugs: ['terminos'] }, authHeader);
  assert.equal(accepted.data.pending.length, 0);

  const exported = await request('GET', '/account/export', undefined, { ...authHeader, 'x-account-password': 'Legal-secret-123' });
  assert.equal(exported.status, 200);
  const serialized = JSON.stringify(exported.data);
  assert.ok(serialized.includes('Legal A'));
  assert.ok(!serialized.includes('Legal B'));
  assert.ok(!serialized.includes('password_hash'));
  assert.ok(!serialized.includes('token_hash'));

  const closed = await request('POST', '/account/close', { password: 'Legal-secret-123', confirm: 'CERRAR MI CUENTA' }, authHeader);
  assert.equal(closed.status, 200);
  assert.equal((await request('POST', '/account/reopen', { password: 'Legal-secret-123' }, authHeader)).status, 200);
  const cidA = first.data.user.company_id;
  const cidB = second.data.user.company_id;
  // Una cuenta activa no puede eliminarse; solo una cerrada (cancelada).
  assert.throws(() => purgeCompany(cidA, first.data.user.id), /cuenta cerrada/);
  assert.ok(get('SELECT id FROM companies WHERE id=?', cidA), 'la empresa activa sigue existiendo');
  assert.equal((await request('POST', '/account/close', { password: 'Legal-secret-123', confirm: 'CERRAR MI CUENTA' }, authHeader)).status, 200);
  purgeCompany(cidA, first.data.user.id);
  assert.equal(get('SELECT id FROM companies WHERE id=?', cidA), undefined);
  assert.ok(get('SELECT id FROM companies WHERE id=?', cidB));
  assert.ok(get("SELECT id FROM platform_audit WHERE action='company.purged' ORDER BY id DESC LIMIT 1"));
});
