import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-reports-ledger-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert, all } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { writeEntry } = await import('../src/ledger.js');

function request(method, url, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { authorization: `Bearer ${token}`,
      ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
      getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); }, write() {},
      end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (error) { reject(error); } } });
    app.handle(req, res, reject);
  });
}

test('familia C devuelve saldos, totales y movimientos exactos aislados por empresa', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const registration = await request('POST', '/auth/register', '', {
    name: 'Admin', email: 'ledger@test.local', password: 'Strong-secret-123', company_name: 'Ledger', accept_terms: true, demo: true,
  });
  assert.equal(registration.status, 201);
  const { token, user } = registration.data;
  const cid = user.company_id;
  const contacts = [
    insert('contacts', { company_id: cid, name: 'Cliente Uno', identification: '101', is_client: 1 }),
    insert('contacts', { company_id: cid, name: 'Proveedor Dos', identification: '202', is_provider: 1 }),
  ];
  const byKey = Object.fromEntries(all('SELECT id,system_key FROM accounts WHERE company_id=?', cid).map((row) => [row.system_key, row.id]));
  const bank = get('SELECT id FROM bank_accounts WHERE company_id=? ORDER BY id LIMIT 1', cid).id;
  const addEntry = (date, number, lines) => writeEntry(cid, { date, number, description: `Prueba ${number}`, ref_type: 'manual', lines });

  addEntry('2025-01-05', 'E-1', [
    { account_id: byKey.receivable, contact_id: contacts[0], debit: 100, credit: 0 },
    { account_id: byKey.sales, contact_id: contacts[0], debit: 0, credit: 100 },
  ]);
  addEntry('2025-02-03', 'E-2', [
    { account_id: byKey.receivable, contact_id: contacts[0], debit: 0, credit: 30 },
    { account_id: byKey.sales, contact_id: contacts[0], debit: 30, credit: 0 },
  ]);
  addEntry('2025-02-04', 'E-3', [
    { account_id: byKey.other_expense, contact_id: contacts[1], debit: 50, credit: 0 },
    { account_id: byKey.cash_group, contact_id: contacts[1], debit: 0, credit: 50 },
  ]);

  const paymentIn = insert('payments', { company_id: cid, direction: 'in', number: 'PI-1', account_id: bank,
    date: '2025-02-05', amount: 80, status: 'posted', method: 'cash' });
  insert('bank_transactions', { company_id: cid, account_id: bank, date: '2025-02-05', amount: 80, ref_type: 'payment_in', ref_id: paymentIn });
  const paymentOutDoc = insert('payments', { company_id: cid, direction: 'out', number: 'PO-1', account_id: bank,
    date: '2025-02-06', amount: 25, status: 'posted', method: 'cash' });
  const billId = insert('purchase_docs', { company_id: cid, doc_type: 'bill', number: 'B-1', contact_id: contacts[1],
    date: '2025-02-01', due_date: '2025-03-01', status: 'open', subtotal: 25, total: 25 });
  insert('payment_allocations', { payment_id: paymentOutDoc, purchase_doc_id: billId, amount: 25 });
  insert('bank_transactions', { company_id: cid, account_id: bank, date: '2025-02-06', amount: -25, ref_type: 'payment_out', ref_id: paymentOutDoc });
  const paymentOutExpense = insert('payments', { company_id: cid, direction: 'out', number: 'PO-2', account_id: bank,
    date: '2025-02-07', amount: 10, status: 'posted', method: 'cash' });
  const categoryId = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1', cid).id;
  insert('payment_allocations', { payment_id: paymentOutExpense, category_id: categoryId, amount: 10 });
  insert('bank_transactions', { company_id: cid, account_id: bank, date: '2025-02-07', amount: -10, ref_type: 'payment_out', ref_id: paymentOutExpense });
  insert('bank_transactions', { company_id: cid, account_id: bank, date: '2025-01-20', amount: 20, ref_type: 'manual' });
  insert('bank_transactions', { company_id: cid, account_id: bank, date: '2025-02-08', amount: 7, ref_type: 'manual' });
  insert('bank_transactions', { company_id: cid, account_id: bank, date: '2025-02-09', amount: -4, ref_type: 'manual' });

  const cash = await request('GET', `/reports/cash-flow?from=2025-02-01&to=2025-02-28&account_id=${bank}`, token);
  assert.equal(cash.status, 200);
  assert.deepEqual(cash.data, [{ period: '2025-02', opening: 20, collections: 80, other_income: 7,
    supplier_payments: 25, expenses: 10, other_outflows: 4, net: 48, closing: 68 }]);

  const otherCompany = await request('POST', '/auth/register', '', {
    name: 'Otro Admin', email: 'other-ledger@test.local', password: 'Strong-secret-123', company_name: 'Otra empresa', accept_terms: true, demo: true,
  });
  assert.equal(otherCompany.status, 201);
  const otherCid = otherCompany.data.user.company_id;
  const otherBank = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', otherCid).id;
  insert('bank_transactions', { company_id: otherCid, account_id: otherBank, date: '2025-02-10', amount: 9000, ref_type: 'manual' });
  const ownCash = await request('GET', '/reports/cash-flow?from=2025-02-01&to=2025-02-28', token);
  assert.equal(ownCash.data.reduce((sum, row) => sum + row.net, 0), 48);

  const ledger = await request('GET', `/reports/ledger-by-third-party?contact_id=${contacts[0]}&from=2025-02-01&to=2025-02-28`, token);
  assert.equal(ledger.status, 200);
  assert.equal(ledger.data.opening_balance, 200);
  assert.deepEqual(ledger.data.rows.map((row) => [row.entry_number, row.debit, row.credit, row.balance]), [
    ['E-2', 0, 30, 170], ['E-2', 30, 0, 140],
  ]);
  assert.equal(ledger.data.closing_balance, 140);
  assert.deepEqual(ledger.data.totals, { debit: 30, credit: 30 });

  const movements = await request('GET', '/reports/movements-by-third-party?from=2025-02-01&to=2025-02-28', token);
  assert.equal(movements.status, 200);
  assert.deepEqual(movements.data.map((row) => [row.contact_id, row.debit, row.credit, row.balance]), [
    [contacts[0], 30, 30, 0], [contacts[1], 50, 50, 0],
  ]);

  const trial = await request('GET', '/reports/trial-balance-by-third-party?from=2025-02-01&to=2025-02-28', token);
  assert.equal(trial.status, 200);
  assert.equal(trial.data.length, 4);
  assert.equal(trial.data.reduce((sum, row) => sum + row.debit, 0), 80);
  assert.equal(trial.data.reduce((sum, row) => sum + row.credit, 0), 80);
  const receivable = trial.data.find((row) => row.contact_id === contacts[0] && row.account_code === '1102');
  assert.deepEqual([receivable.opening, receivable.debit, receivable.credit, receivable.closing], [100, 0, 30, 70]);

  assert.equal((await request('GET', `/reports/ledger-by-third-party?contact_id=${contacts[1]}&from=2025-02-01&to=2025-02-28`, token)).data.rows.length, 2);
  assert.equal((await request('GET', '/reports/movements-by-third-party?from=2025-02-01&to=2025-02-28', token)).data.length, 2);

  const profiles = all('SELECT * FROM role_profiles WHERE company_id=?', cid);
  const sellerId = insert('users', { company_id: cid, name: 'Vendedor', email: 'seller-ledger@test.local',
    password_hash: 'x', role: 'user', profile_id: profiles.find((profile) => profile.name === 'Vendedor').id });
  const counterId = insert('users', { company_id: cid, name: 'Contador', email: 'counter-ledger@test.local',
    password_hash: 'x', role: 'user', profile_id: profiles.find((profile) => profile.name === 'Contador').id });
  insert('sessions', { token: 'seller-ledger-token', token_hash: hashToken('seller-ledger-token'), user_id: sellerId });
  insert('sessions', { token: 'counter-ledger-token', token_hash: hashToken('counter-ledger-token'), user_id: counterId });
  assert.equal((await request('GET', '/reports/movements-by-third-party?from=2025-02-01&to=2025-02-28', 'seller-ledger-token')).status, 403);
  assert.equal((await request('GET', '/reports/movements-by-third-party?from=2025-02-01&to=2025-02-28', 'counter-ledger-token')).status, 200);
});
