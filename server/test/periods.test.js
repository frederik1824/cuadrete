import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-periods-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const now = Object.fromEntries(new Intl.DateTimeFormat('en', {
  timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
}).formatToParts(new Date()).map((p) => [p.type, p.value]));
const year = Number(now.year), month = Number(now.month);
const periodDate = `${now.year}-${now.month}-05`;
const nextMonthDate = new Date(Date.UTC(year, month, 5)).toISOString().slice(0, 10);
let token, cid;

async function request(url, method = 'GET', body, auth = token) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method, url: `/api${url}`,
      headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); }, write() {},
      end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } },
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('períodos contables cierran y bloquean documentos, pagos y asientos', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let result = await request('/auth/register', 'POST', {
    name: 'Admin', email: 'periods@test.local', password: 'Strong-secret-123', company_name: 'Períodos test', accept_terms: true, demo: true,
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  token = result.data.token; cid = result.data.user.company_id;
  const customer = get("SELECT id FROM contacts WHERE company_id=? AND is_client=1 AND system_key IS NULL LIMIT 1", cid).id;
  const provider = get("SELECT id FROM contacts WHERE company_id=? AND is_provider=1 AND system_key IS NULL LIMIT 1", cid).id;
  const service = get("SELECT id FROM items WHERE company_id=? AND type='service' LIMIT 1", cid).id;
  const account = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
  const entries = await request(`/accounting/closing-periods?year=${year}`);
  assert.equal(entries.status, 200); assert.equal(entries.data.length, 12);
  const period = entries.data.find((p) => p.month === month);
  const invoice = await request('/sales/invoice', 'POST', { contact_id: customer, date: periodDate, lines: [{ item_id: service, quantity: 1, price: 40 }] });
  assert.equal(invoice.status, 201, JSON.stringify(invoice.data));
  const bill = await request('/purchases/bill', 'POST', { contact_id: provider, date: periodDate, lines: [{ item_id: service, quantity: 1, price: 30 }] });
  assert.equal(bill.status, 201, JSON.stringify(bill.data));
  const manual = await request('/accounting/entries', 'POST', { date: periodDate, description: 'Asiento de prueba', lines: [
    { account_id: get("SELECT id FROM accounts WHERE company_id=? AND system_key='other_expense'", cid).id, debit: 10 },
    { account_id: get("SELECT id FROM accounts WHERE company_id=? AND system_key='sales'", cid).id, credit: 10 },
  ] });
  assert.equal(manual.status, 201, JSON.stringify(manual.data));

  result = await request(`/accounting/closing-periods/${period.id}/toggle`, 'POST');
  assert.equal(result.status, 200); assert.equal(result.data.status, 'closed'); assert.ok(result.data.closed_by);
  assert.match(result.data.closed_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  const msg = `El período contable ${new Intl.DateTimeFormat('es-DO', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)))} ${year} se encuentra cerrado.`;
  const blockedInvoice = await request('/sales/invoice', 'POST', { contact_id: customer, date: periodDate, lines: [{ item_id: service, quantity: 1, price: 5 }] });
  assert.equal(blockedInvoice.status, 400); assert.equal(blockedInvoice.data.error, msg);
  const blockedBill = await request('/purchases/bill', 'POST', { contact_id: provider, date: periodDate, lines: [{ item_id: service, quantity: 1, price: 5 }] });
  assert.equal(blockedBill.status, 400); assert.equal(blockedBill.data.error, msg);
  const blockedPayment = await request('/payments/in', 'POST', { contact_id: customer, account_id: account, date: periodDate, allocations: [{ doc_id: invoice.data.id, amount: invoice.data.total }] });
  assert.equal(blockedPayment.status, 400); assert.equal(blockedPayment.data.error, msg);
  const blockedEdit = await request(`/sales/invoice/${invoice.data.id}`, 'PUT', { contact_id: customer, date: nextMonthDate, lines: [{ item_id: service, quantity: 1, price: 45 }] });
  assert.equal(blockedEdit.status, 400); assert.equal(blockedEdit.data.error, msg);
  const blockedSalesVoid = await request(`/sales/invoice/${invoice.data.id}/void`, 'POST', {});
  assert.equal(blockedSalesVoid.status, 400); assert.equal(blockedSalesVoid.data.error, msg);
  const blockedBillEdit = await request(`/purchases/bill/${bill.data.id}`, 'PUT', { contact_id: provider, date: nextMonthDate, lines: [{ item_id: service, quantity: 1, price: 35 }] });
  assert.equal(blockedBillEdit.status, 400); assert.equal(blockedBillEdit.data.error, msg);
  const blockedVoid = await request(`/purchases/bill/${bill.data.id}/void`, 'POST', {});
  assert.equal(blockedVoid.status, 400); assert.equal(blockedVoid.data.error, msg);
  const blockedEntry = await request('/accounting/entries', 'POST', { date: periodDate, lines: [
    { account_id: get("SELECT id FROM accounts WHERE company_id=? AND system_key='other_expense'", cid).id, debit: 10 },
    { account_id: get("SELECT id FROM accounts WHERE company_id=? AND system_key='sales'", cid).id, credit: 10 },
  ] });
  assert.equal(blockedEntry.status, 400); assert.equal(blockedEntry.data.error, msg);
  const blockedDelete = await request(`/accounting/entries/${manual.data.id}`, 'DELETE');
  assert.equal(blockedDelete.status, 400); assert.equal(blockedDelete.data.error, msg);

  const nextPeriodList = await request(`/accounting/closing-periods?year=${nextMonthDate.slice(0, 4)}`);
  const nextPeriod = nextPeriodList.data.find((p) => p.month === Number(nextMonthDate.slice(5, 7)));
  const nextInvoice = await request('/sales/invoice', 'POST', { contact_id: customer, date: nextMonthDate, lines: [{ item_id: service, quantity: 1, price: 40 }] });
  assert.equal(nextInvoice.status, 201, JSON.stringify(nextInvoice.data));
  const payment = await request('/payments/in', 'POST', { contact_id: customer, account_id: account, date: nextMonthDate, allocations: [{ doc_id: nextInvoice.data.id, amount: 40 }] });
  assert.equal(payment.status, 201, JSON.stringify(payment.data));
  result = await request(`/accounting/closing-periods/${nextPeriod.id}/toggle`, 'POST'); assert.equal(result.data.status, 'closed');
  const blockedPaymentVoid = await request(`/payments/in/${payment.data.id}/void`, 'POST', {});
  assert.equal(blockedPaymentVoid.status, 400);

  const nonAdminId = insert('users', { company_id: cid, name: 'Usuario', email: 'user-periods@test.local', password_hash: 'x', role: 'user' });
  const nonAdminToken = 'period-user-token'; insert('sessions', { token: nonAdminToken, token_hash: hashToken(nonAdminToken), user_id: nonAdminId });
  const forbiddenReopen = await request(`/accounting/closing-periods/${period.id}/toggle`, 'POST', {}, nonAdminToken);
  assert.equal(forbiddenReopen.status, 403);
  result = await request(`/accounting/closing-periods/${period.id}/toggle`, 'POST');
  assert.equal(result.status, 200); assert.equal(result.data.status, 'open'); assert.ok(result.data.reopened_at); assert.equal(result.data.reopened_by, result.data.closed_by);
});
