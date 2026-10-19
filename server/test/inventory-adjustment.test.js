import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-inventory-adjustments-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get } = await import('../src/db.js');
let token, cid;

async function request(url, method = 'GET', body, auth = token) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('ajustes físicos registran faltantes, sobrantes y respetan períodos cerrados', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await request('/auth/register', 'POST', { name: 'Admin', email: 'inventory-adjustment@test.local', password: 'Strong-secret-123', company_name: 'Ajustes físicos test', accept_terms: true, demo: true });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  token = registered.data.token; cid = registered.data.user.company_id;
  const item = get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'", cid);
  const warehouse = get('SELECT * FROM warehouses WHERE company_id=? AND is_default=1', cid);
  const stock = await request(`/inventory-adjustments/stock?warehouse_id=${warehouse.id}`);
  assert.equal(stock.status, 200);
  assert.equal(stock.data.find((x) => x.id === item.id).system_qty, 40);

  let result = await request('/inventory-adjustments', 'POST', {
    warehouse_id: warehouse.id, date: '2026-10-14', reason: 'merma', notes: 'Conteo de prueba',
    lines: [{ item_id: item.id, counted_qty: 37.5 }],
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.number, 'AJ-000001');
  assert.equal(result.data.lines[0].system_qty, 40);
  assert.equal(result.data.lines[0].diff_qty, -2.5);
  assert.equal(get('SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE item_id=? AND warehouse_id=?', item.id, warehouse.id).q, 37.5);
  let journal = result.data.journal_entry;
  assert.ok(journal);
  let loss = journal.lines.find((l) => l.account_code === '6101');
  let inventory = journal.lines.find((l) => l.account_code === '1104');
  assert.equal(loss.debit, 1300); assert.equal(inventory.credit, 1300);
  assert.equal(journal.lines.reduce((s, l) => s + l.debit, 0), journal.lines.reduce((s, l) => s + l.credit, 0));

  result = await request('/inventory-adjustments', 'POST', {
    warehouse_id: warehouse.id, date: '2026-10-14', reason: 'sobrante',
    lines: [{ item_id: item.id, counted_qty: 40.5 }],
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.number, 'AJ-000002');
  assert.equal(result.data.lines[0].diff_qty, 3);
  assert.equal(get('SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE item_id=? AND warehouse_id=?', item.id, warehouse.id).q, 40.5);
  journal = result.data.journal_entry;
  inventory = journal.lines.find((l) => l.account_code === '1104');
  const income = journal.lines.find((l) => l.account_code === '4202');
  assert.equal(inventory.debit, 1560); assert.equal(income.credit, 1560);
  assert.equal(journal.lines.reduce((s, l) => s + l.debit, 0), journal.lines.reduce((s, l) => s + l.credit, 0));

  const periods = await request('/accounting/closing-periods?year=2025');
  const period = periods.data.find((p) => p.month === 9);
  assert.equal((await request(`/accounting/closing-periods/${period.id}/toggle`, 'POST', {})).data.status, 'closed');
  const blocked = await request('/inventory-adjustments', 'POST', {
    warehouse_id: warehouse.id, date: '2025-09-10', reason: 'conteo_fisico', lines: [{ item_id: item.id, counted_qty: 40 }],
  });
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /período contable septiembre 2025 se encuentra cerrado/);
});
