import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-fase3-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get } = await import('../src/db.js');
let token;
let cid;

async function request(url, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), authorization: `Bearer ${token}` },
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      getHeader(k) { return this.headers[k]; },
      removeHeader(k) { delete this.headers[k]; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
      write() {},
      end(chunk) {
        try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); }
        catch (error) { reject(error); }
      },
    });
    app.handle(req, res, (error) => error && reject(error));
  });
}

test('Fase 3: nota débito, anticipos, saldos y asientos', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let result = await request('/auth/register', 'POST', {
    name: 'Admin', email: 'fase3@test.local', password: 'Strong-secret-123', company_name: 'Fase 3', accept_terms: true, demo: true,
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  token = result.data.token;
  cid = result.data.user.company_id;

  const customer = get("SELECT id FROM contacts WHERE company_id=? AND is_client=1 AND system_key IS NULL LIMIT 1", cid).id;
  const provider = get("SELECT id FROM contacts WHERE company_id=? AND is_provider=1 AND system_key IS NULL LIMIT 1", cid).id;
  const account = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
  const item = get("SELECT id, tax_id FROM items WHERE company_id=? AND reference='MOU-01'", cid);
  const billItem = get("SELECT id, tax_id FROM items WHERE company_id=? AND type='service' LIMIT 1", cid);

  result = await request('/sales/invoice', 'POST', { contact_id: customer, lines: [{ item_id: item.id, quantity: 1, price: 100 }] });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const invoiceId = result.data.id;
  const beforeMoves = get("SELECT COUNT(*) n FROM inventory_movements WHERE company_id=? AND item_id=?", cid, item.id).n;

  result = await request('/sales/sales_debit_note', 'POST', {
    contact_id: customer, related_id: invoiceId, lines: [{ item_id: item.id, quantity: 1, price: 25 }],
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const debitId = result.data.id;
  assert.equal(result.data.number.slice(0, 3), 'B03');
  assert.equal(get("SELECT COUNT(*) n FROM inventory_movements WHERE company_id=? AND item_id=?", cid, item.id).n, beforeMoves);
  result = await request('/payments/in', 'POST', { contact_id: customer, account_id: account, allocations: [{ doc_id: debitId, amount: result.data.total / 2 }] });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  result = await request(`/sales/sales_debit_note/${debitId}/void`, 'POST', {});
  assert.equal(result.status, 400);
  const voidable = await request('/sales/sales_debit_note', 'POST', {
    contact_id: customer, related_id: invoiceId, lines: [{ item_id: item.id, quantity: 1, price: 10 }],
  });
  assert.equal(voidable.status, 201);
  result = await request(`/sales/sales_debit_note/${voidable.data.id}/void`, 'POST', { reason: 'Error de captura' });
  assert.equal(result.status, 200);
  assert.equal(result.data.status, 'void');

  const secondInvoice = await request('/sales/invoice', 'POST', { contact_id: customer, lines: [{ item_id: item.id, quantity: 1, price: 100 }] });
  const thirdInvoice = await request('/sales/invoice', 'POST', { contact_id: customer, lines: [{ item_id: item.id, quantity: 1, price: 100 }] });
  assert.equal(secondInvoice.status, 201);
  assert.equal(thirdInvoice.status, 201);
  const advance = await request('/payments/in', 'POST', { advance: true, contact_id: customer, account_id: account, amount: 60 });
  assert.equal(advance.status, 201, JSON.stringify(advance.data));
  const applied = await request(`/advances/in/${advance.data.id}/apply`, 'POST', {
    allocations: [{ doc_id: secondInvoice.data.id, amount: 25 }, { doc_id: thirdInvoice.data.id, amount: 20 }],
  });
  assert.equal(applied.status, 201, JSON.stringify(applied.data));
  assert.equal(applied.data.available, 15);
  const appToUndo = applied.data.applications[0];
  result = await request(`/advances/applications/${appToUndo.id}`, 'DELETE');
  assert.equal(result.status, 200);
  assert.equal(get('SELECT paid FROM sales_docs WHERE id=?', secondInvoice.data.id).paid, 0);
  assert.equal(get('SELECT paid FROM sales_docs WHERE id=?', thirdInvoice.data.id).paid, 20);
  assert.equal((await request(`/payments/in/${advance.data.id}`)).data.available, 40);

  const bill = await request('/purchases/bill', 'POST', { contact_id: provider, lines: [{ item_id: billItem.id, quantity: 1, price: 80 }] });
  assert.equal(bill.status, 201, JSON.stringify(bill.data));
  const supplierAdvance = await request('/payments/out', 'POST', { advance: true, contact_id: provider, account_id: account, amount: 30 });
  assert.equal(supplierAdvance.status, 201, JSON.stringify(supplierAdvance.data));
  result = await request(`/advances/out/${supplierAdvance.data.id}/apply`, 'POST', { allocations: [{ doc_id: bill.data.id, amount: 30 }] });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(get('SELECT paid FROM purchase_docs WHERE id=?', bill.data.id).paid, 30);

  const receivables = await request('/reports/receivables');
  assert.ok(receivables.data.some((row) => row.id === debitId && row.balance > 0));
  const entries = all('SELECT id FROM journal_entries WHERE company_id=?', cid);
  for (const entry of entries) {
    const sums = get('SELECT SUM(debit) dr, SUM(credit) cr FROM journal_lines WHERE entry_id=?', entry.id);
    assert.ok(Math.abs(sums.dr - sums.cr) < 0.01, `Asiento ${entry.id} descuadrado`);
  }
});
