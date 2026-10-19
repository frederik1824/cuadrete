import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-close-year-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get } = await import('../src/db.js');
const year = 2025;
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

test('cierre anual exige doce meses cerrados y genera un asiento balanceado', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await request('/auth/register', 'POST', { name: 'Admin', email: 'close-year@test.local', password: 'Strong-secret-123', company_name: 'Cierre test', accept_terms: true, demo: true });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  token = registered.data.token; cid = registered.data.user.company_id;
  const months = await request(`/accounting/closing-periods?year=${year}`);
  assert.equal(months.status, 200); assert.equal(months.data.length, 12);
  let result = await request('/accounting/close-year', 'POST', { year });
  assert.equal(result.status, 400);

  const cash = get("SELECT ledger_account_id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).ledger_account_id;
  const sales = get("SELECT id FROM accounts WHERE company_id=? AND system_key='sales'", cid).id;
  const expenses = get("SELECT id FROM accounts WHERE company_id=? AND system_key='other_expense'", cid).id;
  for (const [date, account, amount, direction] of [['2025-01-15', sales, 1000, 'income'], ['2025-02-15', expenses, 300, 'expense']]) {
    const lines = direction === 'income'
      ? [{ account_id: cash, debit: amount }, { account_id: account, credit: amount }]
      : [{ account_id: account, debit: amount }, { account_id: cash, credit: amount }];
    const entry = await request('/accounting/entries', 'POST', { date, description: 'Movimiento de prueba', lines });
    assert.equal(entry.status, 201, JSON.stringify(entry.data));
  }
  for (const period of months.data) {
    const closed = await request(`/accounting/closing-periods/${period.id}/toggle`, 'POST', {});
    assert.equal(closed.status, 200);
  }

  result = await request('/accounting/close-year', 'POST', { year });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.year, year); assert.equal(result.data.number, `CY-${year}`); assert.equal(result.data.result, 700);
  const entry = get('SELECT * FROM journal_entries WHERE id=? AND company_id=?', result.data.entry_id, cid);
  assert.equal(entry.date, `${year}-12-31`); assert.equal(entry.ref_type, 'year_close');
  const totals = get('SELECT SUM(debit) debit,SUM(credit) credit FROM journal_lines WHERE entry_id=?', entry.id);
  assert.equal(totals.debit, totals.credit);
  const retained = get("SELECT l.debit,l.credit FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.entry_id=? AND a.system_key='retained_earnings'", entry.id);
  assert.equal(retained.credit, 700);
  const balances = all(`SELECT a.code,ROUND(SUM(l.debit-l.credit),2) balance FROM accounts a JOIN journal_lines l ON l.account_id=a.id
    JOIN journal_entries e ON e.id=l.entry_id WHERE a.company_id=? AND e.company_id=? AND e.date BETWEEN ? AND ?
    AND (a.code LIKE '4%' OR a.code LIKE '5%' OR a.code LIKE '6%') GROUP BY a.id`, cid, cid, `${year}-01-01`, `${year}-12-31`);
  assert.ok(balances.every((a) => a.balance === 0), JSON.stringify(balances));
  assert.equal((await request('/accounting/close-year', 'POST', { year })).status, 409);
});
