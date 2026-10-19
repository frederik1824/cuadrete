import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-tours-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
const { app } = await import('../src/index.js');
  const { all, get, run } = await import('../src/db.js');
const { purgeCompany } = await import('../src/legal.js');

function request(method, url, token, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...extraHeaders, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, setHeader() {}, getHeader() {}, removeHeader() {}, writeHead(status) { this.statusCode = status; }, write() {}, end(chunk) {
      try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || 'null')) }); }
      catch { resolve({ status: this.statusCode, data: String(chunk || '') }); }
    } });
    app.handle(req, res, reject);
  });
}

async function register(suffix) {
  const response = await request('POST', '/auth/register', '', { name: 'Admin', email: `tour-${suffix}@test.local`, password: 'secret-pass-1', company_name: `Empresa ${suffix}`, accept_terms: true });
  assert.equal(response.status, 201);
  return response.data;
}

test('progreso de guías: lectura, upsert y aislamiento por usuario/empresa', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const a = await register('a');
  const b = await register('b');
  const saved = await request('PUT', '/tours/bienvenida', a.token, { status: 'in_progress', step: 2 });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.step, 2);
  const updated = await request('PUT', '/tours/bienvenida', a.token, { status: 'completed', step: 6 });
  assert.equal(updated.data.status, 'completed');
  const mine = await request('GET', '/tours', a.token);
  const theirs = await request('GET', '/tours', b.token);
  assert.equal(mine.data.length, 1);
  assert.equal(mine.data[0].step, 6);
  assert.equal(theirs.data.length, 0);
  assert.equal(get('SELECT COUNT(*) AS n FROM tour_progress WHERE user_id IN (?,?)', a.user.id, b.user.id).n, 1);
  const exportResponse = await request('GET', '/account/export', a.token, undefined, { 'x-account-password': 'secret-pass-1' });
  assert.equal(exportResponse.status, 200);
  assert.equal(exportResponse.data.data.tour_progress[0].tour_id, 'bienvenida');
});

test('progreso de guías valida id, estado y paso; usuarios sin permiso de módulo pueden guardarlo', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const account = await register('validations');
  for (const [id, body] of [
    ['desconocida', { status: 'new', step: 0 }],
    ['bienvenida', { status: 'pending', step: 0 }],
    ['bienvenida', { status: 'new', step: -1 }],
    ['bienvenida', { status: 'new', step: 51 }],
    ['bienvenida', { status: 'new', step: 1.5 }],
  ]) assert.equal((await request('PUT', `/tours/${id}`, account.token, body)).status, 400);

  const userId = account.user.id;
  const user = all('SELECT * FROM users WHERE id=?', userId)[0];
  const companyId = account.user.company_id;
  const subscription = get('SELECT plan_id FROM subscriptions WHERE company_id=?', companyId);
  run('UPDATE plans SET max_invoices=1 WHERE id=?', subscription.plan_id);
  const contactId = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', companyId).id;
  const now = new Date().toISOString();
  for (let index = 0; index < 2; index += 1) {
    run(`INSERT INTO sales_docs(company_id,doc_type,contact_id,date,created_at,status,total)
      VALUES(?,'invoice',?,?,?,'open',1)`, companyId, contactId, now.slice(0, 10), now);
  }
  run("UPDATE subscriptions SET status='exceeded',exceeded_at='2020-01-01',grace_until='2020-01-02' WHERE company_id=?", companyId);
  run("UPDATE users SET role='cashier' WHERE id=?", userId);
  // El cajero no tiene permiso de reportes y la empresa está en solo lectura.
  const saved = await request('PUT', '/tours/reportes', account.token, { status: 'in_progress', step: 0 });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.id, 'reportes');
  assert.equal(get('SELECT status FROM tour_progress WHERE user_id=? AND tour_id=?', userId, 'reportes').status, 'in_progress');
  assert.ok(user);
});

test('la purga de empresa elimina también el progreso de sus usuarios', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const account = await register('purge');
  const saved = await request('PUT', '/tours/contactos', account.token, { status: 'in_progress', step: 1 });
  assert.equal(saved.status, 200);
  run("UPDATE subscriptions SET status='canceled' WHERE company_id=?", account.user.company_id);
  purgeCompany(account.user.company_id);
  assert.equal(get('SELECT COUNT(*) AS count FROM tour_progress WHERE user_id=?', account.user.id).count, 0);
});
