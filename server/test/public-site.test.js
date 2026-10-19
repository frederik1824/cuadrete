import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-public-site-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
const { app } = await import('../src/index.js');
const { all, run } = await import('../src/db.js');

function request(url) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    Object.assign(req, { method: 'GET', url: `/api${url}`, headers: {}, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; },
      removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); },
      write() {}, end(body) { try { resolve({ status: this.statusCode, data: JSON.parse(String(body || 'null')) }); } catch (e) { reject(e); } },
    });
    app.handle(req, res, reject);
  });
}

test('planes públicos no requieren sesión y exponen solo campos permitidos de planes activos', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const inactive = all('SELECT id FROM plans ORDER BY id DESC LIMIT 1')[0];
  run('UPDATE plans SET active=0 WHERE id=?', inactive.id);
  const response = await request('/public/plans');
  assert.equal(response.status, 200);
  assert.ok(response.data.length > 0);
  assert.ok(response.data.every((plan) => plan.code !== all('SELECT code FROM plans WHERE id=?', inactive.id)[0].code));
  const fields = ['code', 'name', 'max_invoices', 'max_amount', 'price_usd', 'max_users', 'sort_order'];
  for (const plan of response.data) {
    assert.deepEqual(Object.keys(plan).sort(), [...fields].sort());
    assert.equal(JSON.stringify(plan).includes('company'), false);
  }
});
