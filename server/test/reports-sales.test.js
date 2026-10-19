import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-reports-sales-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');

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

function seedDoc(cid, contactId, values) {
  return insert('sales_docs', {
    company_id: cid, contact_id: contactId, doc_type: 'invoice', number: 'INV',
    date: '2026-09-10', status: 'open', subtotal: 0, discount: 0,
    tax: 0, total: 0, paid: 0, ...values,
  });
}

test('familia ventas: cifras, aislamiento, permisos y estado de cuenta', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const registered = await request('POST', '/auth/register', '', {
    name: 'Admin', email: 'reports-sales@test.local', password: 'Strong-secret-123',
    company_name: 'Ventas Test', accept_terms: true, demo: true,
  });
  assert.equal(registered.status, 201);
  const cid = registered.data.user.company_id;
  const token = registered.data.token;
  const contact = insert('contacts', {
    company_id: cid, name: 'Cliente Uno', identification: '101', email: 'uno@test.do',
    phone: '8090000000', is_client: 1,
  });
  const account = insert('bank_accounts', { company_id: cid, name: 'Caja prueba', type: 'cash' });
  const wh1 = insert('warehouses', { company_id: cid, name: 'Almacén Norte' });
  const wh2 = insert('warehouses', { company_id: cid, name: 'Almacén Sur' });

  const openingId = seedDoc(cid, contact, {
    number: 'A-OPEN', date: '2026-08-20', subtotal: 100, tax: 18, total: 118, paid: 20,
  });
  const firstId = seedDoc(cid, contact, {
    number: 'A-100', date: '2026-09-05', seller: 'Ana', warehouse_id: wh1,
    subtotal: 100, tax: 18, total: 118, paid: 20,
  });
  const secondId = seedDoc(cid, contact, {
    number: 'B-200', date: '2026-09-06', seller: 'Beto', warehouse_id: wh2,
    subtotal: 50, tax: 9, total: 59, paid: 0,
  });
  seedDoc(cid, contact, {
    doc_type: 'credit_note', number: 'CN-10', date: '2026-09-07', seller: 'Ana',
    warehouse_id: wh1, related_id: firstId, subtotal: 10, tax: 1.8, total: 11.8, paid: 0,
  });
  seedDoc(cid, contact, {
    doc_type: 'sales_debit_note', number: 'DN-30', date: '2026-09-08', seller: 'Ana',
    warehouse_id: wh1, subtotal: 30, tax: 5.4, total: 35.4, paid: 0,
  });
  seedDoc(cid, contact, {
    number: 'VOID', date: '2026-09-09', status: 'void', seller: 'Ana',
    subtotal: 900, tax: 162, total: 1062,
  });
  seedDoc(cid, contact, {
    number: 'DRAFT', date: '2026-09-10', status: 'draft', seller: 'Ana',
    subtotal: 800, tax: 144, total: 944,
  });
  const noSellerId = seedDoc(cid, contact, {
    number: 'NO-SELLER', date: '2026-09-11', warehouse_id: wh2,
    subtotal: 20, tax: 3.6, total: 23.6,
  });
  const oldPayment = insert('payments', {
    company_id: cid, direction: 'in', number: 'P-OLD', contact_id: contact,
    account_id: account, date: '2026-08-25', amount: 20, status: 'open',
  });
  insert('payment_allocations', { payment_id: oldPayment, sales_doc_id: openingId, amount: 20 });
  const payment = insert('payments', {
    company_id: cid, direction: 'in', number: 'P-20', contact_id: contact,
    account_id: account, date: '2026-09-12', amount: 20, status: 'open',
  });
  insert('payment_allocations', { payment_id: payment, sales_doc_id: firstId, amount: 20 });
  const advance = insert('payments', {
    company_id: cid, direction: 'in', number: 'ADV-10', contact_id: contact,
    account_id: account, date: '2026-09-13', amount: 10, status: 'open', kind: 'advance',
  });
  insert('advance_applications', {
    company_id: cid, payment_id: advance, sales_doc_id: secondId, amount: 10, date: '2026-09-13',
  });
  insert('sales_doc_lines', { doc_id: firstId, description: 'Línea A', quantity: 2, subtotal: 100, tax_amount: 18, total: 118 });
  insert('sales_doc_lines', { doc_id: secondId, description: 'Línea B', quantity: 1, subtotal: 50, tax_amount: 9, total: 59 });
  insert('sales_doc_lines', { doc_id: noSellerId, description: 'Línea C', quantity: 3, subtotal: 20, tax_amount: 3.6, total: 23.6 });
  const creditId = get("SELECT id FROM sales_docs WHERE number='CN-10'").id;
  const debitId = get("SELECT id FROM sales_docs WHERE number='DN-30'").id;
  insert('sales_doc_lines', { doc_id: creditId, description: 'Devolución', quantity: 1, subtotal: 10, tax_amount: 1.8, total: 11.8 });
  insert('sales_doc_lines', { doc_id: debitId, description: 'Ajuste débito', quantity: 1, subtotal: 30, tax_amount: 5.4, total: 35.4 });
  const otherCompany = insert('companies', { name: 'Otra empresa' });
  const otherContact = insert('contacts', { company_id: otherCompany, name: 'Ajeno', is_client: 1 });
  seedDoc(otherCompany, otherContact, {
    number: 'OTHER', date: '2026-09-05', subtotal: 999, tax: 179.82, total: 1178.82,
  });

  const period = '?from=2026-09-01&to=2026-09-30';
  const general = await request('GET', `/reports/sales-general${period}`, token);
  assert.equal(general.status, 200);
  assert.deepEqual(general.data.map((row) => row.number), ['A-100', 'B-200', 'CN-10', 'DN-30', 'NO-SELLER']);
  assert.deepEqual(general.data.map(({ subtotal, tax, total }) => [subtotal, tax, total]), [
    [100, 18, 118], [50, 9, 59], [-10, -1.8, -11.8], [30, 5.4, 35.4], [20, 3.6, 23.6],
  ]);
  assert.equal(general.data.reduce((sum, row) => sum + row.total, 0), 224.2);
  assert.equal(general.data.some((row) => row.contact_name === 'Ajeno'), false);
  assert.equal((await request('GET', `/reports/sales-general${period}&seller=Ana`, token)).data.length, 3);
  assert.equal((await request('GET', `/reports/sales-general${period}&contact_id=999999`, token)).data.length, 0);

  const bySeller = await request('GET', `/reports/sales-by-seller${period}`, token);
  assert.equal(bySeller.status, 200);
  const sellerRows = Object.fromEntries(bySeller.data.map((row) => [row.seller, row]));
  assert.deepEqual(
    ['Ana', 'Beto', 'Sin vendedor'].map((seller) => {
      const row = sellerRows[seller];
      return [row.docs, row.subtotal, row.tax, row.total, row.collected, row.average_ticket];
    }),
    [[1, 120, 21.6, 141.6, 20, 118], [1, 50, 9, 59, 10, 59], [1, 20, 3.6, 23.6, 0, 23.6]],
  );

  const byWarehouse = await request('GET', `/reports/sales-by-warehouse${period}`, token);
  assert.equal(byWarehouse.status, 200);
  const warehouses = Object.fromEntries(byWarehouse.data.map((row) => [row.warehouse, row]));
  assert.deepEqual(
    ['Almacén Norte', 'Almacén Sur'].map((name) => {
      const row = warehouses[name];
      return [row.docs, row.units, row.subtotal, row.tax, row.total];
    }),
    [[3, 2, 120, 21.6, 141.6], [2, 4, 70, 12.6, 82.6]],
  );

  const statement = await request(
    'GET', '/reports/customer-statement?contact_id=' + contact + '&from=2026-09-01&to=2026-09-30', token,
  );
  assert.equal(statement.status, 200);
  assert.equal(statement.data.opening_balance, 98);
  assert.deepEqual(statement.data.totals, { charges: 236, credits: 41.8 });
  assert.equal(statement.data.closing_balance, 292.2);
  assert.equal(statement.data.rows.at(-1).balance, 292.2);
  assert.equal(statement.data.rows.reduce((sum, row) => sum + row.charge - row.credit, 0), 194.2);
  assert.equal((await request('GET', `/reports/customer-statement?contact_id=${otherContact}&from=2026-09-01&to=2026-09-30`, token)).status, 404);
  assert.equal((await request('GET', '/reports/customer-statement?from=2026-09-01&to=2026-09-30', token)).status, 400);

  const profiles = get('SELECT id FROM role_profiles WHERE company_id=? AND name=?', cid, 'Vendedor');
  const counterProfile = get('SELECT id FROM role_profiles WHERE company_id=? AND name=?', cid, 'Contador');
  const seller = insert('users', {
    company_id: cid, name: 'Seller', email: 'seller-reports@test.local', password_hash: 'x', role: 'user',
    profile_id: profiles.id,
  });
  const counter = insert('users', {
    company_id: cid, name: 'Counter', email: 'counter-reports@test.local', password_hash: 'x', role: 'user',
    profile_id: counterProfile.id,
  });
  insert('sessions', { token: 'seller-reports-token', token_hash: hashToken('seller-reports-token'), user_id: seller });
  insert('sessions', { token: 'counter-reports-token', token_hash: hashToken('counter-reports-token'), user_id: counter });
  assert.equal((await request('GET', `/reports/sales-general${period}`, 'seller-reports-token')).status, 403);
  assert.equal((await request('GET', `/reports/sales-general${period}`, 'counter-reports-token')).status, 200);
});
