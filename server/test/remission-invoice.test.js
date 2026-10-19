import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-remission-invoice-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get } = await import('../src/db.js');
let token;

async function request(url, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), authorization: `Bearer ${token}` }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('facturar conduce asociado preserva el stock ya despachado', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await request('/auth/register', 'POST', { name: 'Admin', email: 'remission@test.local', password: 'Strong-secret-123', company_name: 'Conduces test', accept_terms: true, demo: true });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  token = registered.data.token;
  const cid = registered.data.user.company_id;
  const customer = get("SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1", cid).id;
  const item = get("SELECT id, price FROM items WHERE company_id=? AND reference='MOU-01'", cid);
  const warehouse = get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', cid).id;
  const initial = get('SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?', cid, item.id, warehouse).q;

  const remission = await request('/sales/remission', 'POST', { contact_id: customer, warehouse_id: warehouse, lines: [{ item_id: item.id, quantity: 2, price: item.price }] });
  assert.equal(remission.status, 201, JSON.stringify(remission.data));
  const afterDispatch = get('SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?', cid, item.id, warehouse).q;
  assert.equal(afterDispatch, initial - 2);
  const pending = await request(`/sales/remissions/pending?contact_id=${customer}`);
  assert.equal(pending.status, 200);
  assert.equal(pending.data.length, 1);

  const source = remission.data.lines[0];
  const invoice = await request('/sales/invoice', 'POST', {
    contact_id: customer, warehouse_id: warehouse, remission_ids: [remission.data.id],
    lines: [{ item_id: source.item_id, description: source.description, quantity: source.quantity, price: source.price,
      discount_pct: source.discount_pct, tax_id: source.tax_id, tax_ids: source.taxes, remission_line_id: source.id }],
  });
  assert.equal(invoice.status, 201, JSON.stringify(invoice.data));
  const afterInvoice = get('SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?', cid, item.id, warehouse).q;
  assert.equal(afterInvoice, afterDispatch);
  assert.equal(get('SELECT status FROM sales_docs WHERE id=?', remission.data.id).status, 'closed');
  assert.deepEqual(invoice.data.remission_ids, [remission.data.id]);
  assert.equal((await request(`/sales/remissions/pending?contact_id=${customer}`)).data.length, 0);
  assert.equal(get("SELECT COUNT(*) n FROM inventory_movements WHERE company_id=? AND ref_type='remission' AND ref_id=?", cid, remission.data.id).n, 1);
});
