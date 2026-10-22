import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-void-paid-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
let token, cid;

async function request(url, method = 'GET', body, auth = token, contentType = 'application/json') {
  return new Promise((resolve, reject) => {
    let bytes;
    if (typeof body === 'string') {
      bytes = Buffer.from(body);
    } else if (body) {
      bytes = Buffer.from(JSON.stringify(body));
    } else {
      bytes = Buffer.alloc(0);
    }
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: {
        'content-type': contentType,
        'content-length': String(bytes.length),
        ...(auth ? { authorization: `Bearer ${auth}` } : {})
      },
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1'
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      getHeader(k) { return this.headers[k]; },
      removeHeader(k) { delete this.headers[k]; },
      writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); },
      write() {},
      end(chunk) {
        try {
          resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) });
        } catch (e) {
          reject(e);
        }
      }
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

let accId;

test('anular un gasto menor deja "pagado" en 0 y sin hallazgos de conciliación', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await request('/auth/register', 'POST', {
    name: 'Admin Gastos', email: 'void-paid@test.local', password: 'secretPassword1',
    company_name: 'Empresa Gastos', accept_terms: true, demo: true
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  token = registered.data.token;
  accId = (await request('/bank-accounts', 'POST', { name: 'Caja chica', type: 'cash', currency: 'DOP', initial_balance: 5000 })).data.id;
  const categories = await request('/expense-categories');
  const category = categories.data[0].id;

  const created = await request('/purchases/minor_expense', 'POST', {
    account_id: accId, date: new Date().toISOString().slice(0, 10), lines: [{ category_id: category, quantity: 1, price: 500 }]
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id;
  assert.equal(created.data.paid, created.data.total);

  const voided = await request(`/purchases/minor_expense/${id}/void`, 'POST', { reason: 'Error de captura' });
  assert.equal(voided.status, 200, JSON.stringify(voided.data));
  assert.equal(voided.data.status, 'void');
  assert.equal(voided.data.paid, 0, 'el gasto anulado no debe conservar lo pagado');

  const { db } = await import('../src/db.js');
  const { reconcile } = await import('../src/reconcile.js');
  const result = reconcile(db);
  assert.equal(result.ok, true, JSON.stringify(result.checks.filter((c) => c.count)));
});
