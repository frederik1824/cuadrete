import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { reconcile } from '../src/reconcile.js';

const dir = mkdtempSync(path.join(tmpdir(), 'inventory-company-scope-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert, run, db } = await import('../src/db.js');
const { addMovement, recalcItemQty, SQL_ITEM_STOCK_TOTAL, SQL_ITEM_STOCK_BY_WAREHOUSE } = await import('../src/lib.js');

async function request(url, method = 'GET', body, token) {
  return await new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('consultas de inventario se limitan a la empresa y usan índices', async (t) => {
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const a = await request('/auth/register', 'POST', { name: 'A', email: 'stock-a@test.local', password: 'Strong-secret-123', company_name: 'Stock A', accept_terms: true, demo: true });
  const b = await request('/auth/register', 'POST', { name: 'B', email: 'stock-b@test.local', password: 'Strong-secret-123', company_name: 'Stock B', accept_terms: true, demo: true });
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  const cidA = a.data.user.company_id, cidB = b.data.user.company_id;
  const whA = insert('warehouses', { company_id: cidA, name: 'A principal', is_default: 1 });
  const whA2 = insert('warehouses', { company_id: cidA, name: 'A secundaria' });
  const whB = insert('warehouses', { company_id: cidB, name: 'B principal', is_default: 1 });
  const itemA = insert('items', { company_id: cidA, type: 'product', name: 'A stock', cost: 4, price: 10, track_inventory: 1, quantity: 0, allow_negative: 0 });
  const itemB = insert('items', { company_id: cidB, type: 'product', name: 'B stock', cost: 7, price: 20, track_inventory: 1, quantity: 0, allow_negative: 0 });
  for (let i = 0; i < 2000; i++) {
    insert('inventory_movements', { company_id: cidA, item_id: itemA, date: '2026-10-21', quantity: i === 0 ? 10 : 0, warehouse_id: whA, ref_type: 'adjustment' });
    insert('inventory_movements', { company_id: cidB, item_id: itemB, date: '2026-10-21', quantity: 1, warehouse_id: whB, ref_type: 'adjustment' });
  }
  // The application schema already owns warehouse_id and the PM-D1 index when initialized.
  // Rebuild the expected plans with the application's actual schema and named indexes.
  for (const sql of [SQL_ITEM_STOCK_TOTAL, SQL_ITEM_STOCK_BY_WAREHOUSE]) {
    const plan = all(`EXPLAIN QUERY PLAN ${sql}`, cidA, itemA, ...(sql === SQL_ITEM_STOCK_BY_WAREHOUSE ? [whA] : []));
    const detail = plan.map((row) => row.detail).join(' ');
    assert.doesNotMatch(detail, /SCAN inventory_movements/);
    assert.match(detail, /idx_inv_mov|idx_inventory_item_warehouse/);
  }

  recalcItemQty(itemA); recalcItemQty(itemB);
  assert.equal(get('SELECT quantity FROM items WHERE id=?', itemA).quantity, 10);
  assert.equal(get('SELECT quantity FROM items WHERE id=?', itemB).quantity, 2000);
  assert.throws(() => addMovement(cidA, { item_id: itemA, date: '2026-10-21', quantity: -11, ref_type: 'sale', ref_id: 1, warehouse_id: whA }), /No hay suficiente "A stock" en el almacén A principal: disponible 10, requerido 11\./);
  run('UPDATE items SET allow_negative=1 WHERE id=?', itemA);
  assert.doesNotThrow(() => addMovement(cidA, { item_id: itemA, date: '2026-10-21', quantity: -11, ref_type: 'sale', ref_id: 2, warehouse_id: whA }));
  run('UPDATE items SET allow_negative=0 WHERE id=?', itemA);
  addMovement(cidA, { item_id: itemA, date: '2026-10-21', quantity: 11, ref_type: 'adjustment', ref_id: 3, warehouse_id: whA });
  const transferFail = await request('/warehouses/transfer', 'POST', { from_id: whA2, to_id: whA, lines: [{ item_id: itemA, quantity: 1 }] }, a.data.token);
  assert.equal(transferFail.status, 400);
  const transferOk = await request('/warehouses/transfer', 'POST', { from_id: whA, to_id: whA2, lines: [{ item_id: itemA, quantity: 1 }] }, a.data.token);
  assert.equal(transferOk.status, 201);
  const warehouseList = await request('/warehouses', 'GET', undefined, a.data.token);
  assert.equal(warehouseList.status, 200);
  const listedA = warehouseList.data.find((w) => w.id === whA);
  assert.equal(listedA.items, 1);
  assert.equal(listedA.value, 36);
  const report = await request(`/reports/inventory-value?warehouse_id=${whA}`, 'GET', undefined, a.data.token);
  assert.equal(report.status, 200);
  assert.equal(report.data.find((r) => r.id === itemA).quantity, 9);
  const result = reconcile(db);
  assert.equal(result.checks.find((c) => c.id === 'inventory_vs_movements').count, 0);
  assert.equal(get('SELECT quantity FROM items WHERE id=?', itemA).quantity, 10);
  assert.equal(get('SELECT quantity FROM items WHERE id=?', itemB).quantity, 2000);
});
