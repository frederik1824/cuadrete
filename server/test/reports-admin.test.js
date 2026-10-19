import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-reports-admin-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');

function request(method, url, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method, url: `/api${url}`,
      headers: { authorization: `Bearer ${token}`, ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      getHeader(name) { return this.headers[name]; },
      removeHeader(name) { delete this.headers[name]; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
      write() {},
      end(chunk) {
        try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); }
        catch (error) { reject(error); }
      },
    });
    app.handle(req, res, reject);
  });
}

async function register(email, companyName) {
  const result = await request('POST', '/auth/register', '', {
    name: 'Admin', email, password: 'Strong-secret-123', company_name: companyName, accept_terms: true,
  });
  assert.equal(result.status, 201);
  return result.data;
}

function doc(table, cid, contactId, values) {
  return insert(table, {
    company_id: cid, contact_id: contactId, date: '2025-01-15', status: 'open',
    subtotal: 0, discount: 0, tax: 0, total: 0, paid: 0, ...values,
  });
}

test('familia B devuelve cifras exactas, meses completos y respeta empresa y permisos', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const first = await register('admin@reports-b.test', 'Empresa B');
  const cid = first.user.company_id;
  const clientId = insert('contacts', { company_id: cid, name: 'Cliente B', identification: '001', is_client: 1 });
  const providerId = insert('contacts', { company_id: cid, name: 'Proveedor B', identification: '002', is_provider: 1 });

  doc('sales_docs', cid, clientId, { doc_type: 'invoice', number: 'F-1', date: '2025-01-10', status: 'closed', subtotal: 100, tax: 18, total: 118, paid: 80 });
  doc('sales_docs', cid, clientId, { doc_type: 'credit_note', number: 'NC-1', date: '2025-01-20', subtotal: 20, tax: 3.6, total: 23.6, paid: 0 });
  doc('sales_docs', cid, clientId, { doc_type: 'sales_debit_note', number: 'ND-1', date: '2025-02-10', subtotal: 10, tax: 1.8, total: 11.8, paid: 0 });
  doc('sales_docs', cid, clientId, { doc_type: 'invoice', number: 'VOID', date: '2025-02-12', status: 'void', subtotal: 900, tax: 162, total: 1062 });
  doc('sales_docs', cid, clientId, { doc_type: 'invoice', number: 'DRAFT', date: '2025-02-13', status: 'draft', subtotal: 800, tax: 144, total: 944 });
  doc('sales_docs', cid, clientId, { doc_type: 'invoice', number: 'F-OLD', date: '2024-12-10', subtotal: 30, tax: 5.4, total: 35.4 });

  doc('purchase_docs', cid, providerId, { doc_type: 'bill', number: 'B-1', ncf: 'N-1', date: '2025-01-12', subtotal: 40, tax: 7.2, total: 47.2, paid: 10 });
  doc('purchase_docs', cid, providerId, { doc_type: 'minor_expense', number: 'ME-1', date: '2025-01-18', subtotal: 5, tax: 0.9, total: 5.9 });
  doc('purchase_docs', cid, providerId, { doc_type: 'debit_note', number: 'DN-1', ncf: 'N-DN', date: '2025-02-05', subtotal: 4, tax: 0.72, total: 4.72, paid: 0 });
  doc('purchase_docs', cid, providerId, { doc_type: 'bill', number: 'B-VOID', date: '2025-02-06', status: 'void', subtotal: 700, tax: 126, total: 826 });
  doc('purchase_docs', cid, providerId, { doc_type: 'bill', number: 'B-OLD', date: '2024-12-10', subtotal: 8, tax: 1.44, total: 9.44 });

  const accountId = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', cid).id;
  insert('payments', { company_id: cid, direction: 'in', number: 'RC-1', contact_id: clientId, account_id: accountId, date: '2025-01-21', amount: 25, status: 'posted' });
  insert('payments', { company_id: cid, direction: 'out', number: 'PG-1', contact_id: providerId, account_id: accountId, date: '2025-02-08', amount: 12, status: 'posted' });
  insert('payments', { company_id: cid, direction: 'in', number: 'RC-VOID', contact_id: clientId, account_id: accountId, date: '2025-02-09', amount: 500, status: 'void' });
  insert('payments', { company_id: cid, direction: 'out', number: 'PG-OLD', contact_id: providerId, account_id: accountId, date: '2024-12-09', amount: 6, status: 'posted' });

  const second = await register('other@reports-b.test', 'Otra empresa');
  const otherContact = insert('contacts', { company_id: second.user.company_id, name: 'No incluir', is_client: 1 });
  doc('sales_docs', second.user.company_id, otherContact, { doc_type: 'invoice', number: 'OTHER', date: '2025-01-15', subtotal: 999, total: 999 });

  const range = '?from=2025-01-01&to=2025-03-31';
  const income = await request('GET', `/reports/income-vs-purchases${range}`, first.token);
  assert.equal(income.status, 200);
  assert.deepEqual(income.data, [
    { period: '2025-01', sales: 80, purchases: 45, difference: 35 },
    { period: '2025-02', sales: 10, purchases: -4, difference: 14 },
    { period: '2025-03', sales: 0, purchases: 0, difference: 0 },
  ]);

  const transactions = await request('GET', `/reports/transactions${range}`, first.token);
  assert.equal(transactions.status, 200);
  assert.equal(transactions.data.length, 12);
  assert.deepEqual(Object.keys(transactions.data[0]), ['date', 'type', 'label', 'number', 'contact_name', 'amount', 'status']);
  assert.equal(transactions.data.some((row) => row.number === 'OTHER'), false);
  assert.deepEqual(transactions.data.map((row) => [row.number, row.amount, row.status]), [
    ['F-1', 100, 'closed'], ['B-1', 40, 'open'], ['ME-1', 5, 'open'], ['NC-1', -20, 'open'],
    ['RC-1', 25, 'posted'], ['DN-1', -4, 'open'], ['B-VOID', 700, 'void'], ['PG-1', -12, 'posted'],
    ['RC-VOID', 500, 'void'], ['ND-1', 10, 'open'], ['VOID', 900, 'void'], ['DRAFT', 800, 'draft'],
  ]);
  assert.deepEqual(transactions.data.filter((row) => row.status === 'void').map((row) => row.number).sort(), ['B-VOID', 'RC-VOID', 'VOID']);
  assert.equal(transactions.data.find((row) => row.number === 'RC-1').amount, 25);
  assert.equal(transactions.data.find((row) => row.number === 'PG-1').amount, -12);
  const paymentFilter = await request('GET', `/reports/transactions${range}&type=payment_in`, first.token);
  assert.deepEqual(paymentFilter.data.map((row) => row.number), ['RC-1', 'RC-VOID']);

  const purchases = await request('GET', `/reports/purchases-general${range}`, first.token);
  assert.equal(purchases.status, 200);
  assert.equal(purchases.data.length, 3);
  assert.deepEqual(purchases.data.map((row) => [row.number, row.subtotal, row.tax, row.total, row.paid, row.balance]), [
    ['B-1', 40, 7.2, 47.2, 10, 37.2], ['ME-1', 5, 0.9, 5.9, 0, 5.9], ['DN-1', -4, -0.72, -4.72, 0, -4.72],
  ]);
  const filteredPurchases = await request('GET', `/reports/purchases-general${range}&contact_id=${providerId}`, first.token);
  assert.deepEqual(filteredPurchases.data, purchases.data);

  const annual = await request('GET', '/reports/annual?year=2025', first.token);
  assert.equal(annual.status, 200);
  assert.equal(annual.data.rows.length, 12);
  assert.deepEqual(annual.data.rows[0], { month: 1, label: '2025-01', sales: 80, purchases: 45, itbis_sales: 14.4, itbis_purchases: 8.1, collected: 25, paid: 0, result: 35 });
  assert.deepEqual(annual.data.rows[1], { month: 2, label: '2025-02', sales: 10, purchases: -4, itbis_sales: 1.8, itbis_purchases: -0.72, collected: 0, paid: 12, result: 14 });
  assert.deepEqual(annual.data.rows[11], { month: 12, label: '2025-12', sales: 0, purchases: 0, itbis_sales: 0, itbis_purchases: 0, collected: 0, paid: 0, result: 0 });
  assert.deepEqual(annual.data.totals, { sales: 90, purchases: 41, itbis_sales: 16.2, itbis_purchases: 7.38, collected: 25, paid: 12, result: 49 });
  for (const key of Object.keys(annual.data.totals)) {
    assert.equal(annual.data.totals[key], annual.data.rows.reduce((sum, row) => sum + row[key], 0));
  }

  const { insert: add } = await import('../src/db.js');
  const { hashToken } = await import('../src/lib.js');
  const sellerProfile = get("SELECT id FROM role_profiles WHERE company_id=? AND name='Vendedor'", cid).id;
  const counterProfile = get("SELECT id FROM role_profiles WHERE company_id=? AND name='Contador'", cid).id;
  const sellerId = add('users', { company_id: cid, name: 'Seller', email: 'seller@reports-b.test', password_hash: 'x', role: 'cashier' });
  const counterId = add('users', { company_id: cid, name: 'Counter', email: 'counter@reports-b.test', password_hash: 'x', role: 'cashier' });
  assert.equal((await request('PUT', `/users/${sellerId}`, first.token, { profile_id: sellerProfile })).status, 200);
  assert.equal((await request('PUT', `/users/${counterId}`, first.token, { profile_id: counterProfile })).status, 200);
  add('sessions', { token: 'seller-reports-b', token_hash: hashToken('seller-reports-b'), user_id: sellerId });
  add('sessions', { token: 'counter-reports-b', token_hash: hashToken('counter-reports-b'), user_id: counterId });
  assert.equal((await request('GET', `/reports/transactions${range}`, 'seller-reports-b')).status, 403);
  assert.equal((await request('GET', `/reports/transactions${range}`, 'counter-reports-b')).status, 200);
  assert.equal((await request('GET', `/reports/annual?year=2025`, 'seller-reports-b')).status, 403);
  assert.equal((await request('GET', `/reports/annual?year=2025`, 'counter-reports-b')).status, 200);
});
