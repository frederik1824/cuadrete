import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-fixed-assets-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');
const base = '/api';

async function request(url, method = 'GET', body, token) {
  return await new Promise((resolve, reject) => {
    const bytes = body == null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body));
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method, url: base + url, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; },
      writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {},
      end(chunk) { const raw = String(chunk || ''); try { resolve({ status: this.statusCode, data: JSON.parse(raw) }); } catch { resolve({ status: this.statusCode, data: raw }); } },
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('registra activos, deprecia según método y genera asientos balanceados sin duplicar períodos', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const auth = await request('/auth/register', 'POST', {
    name: 'Admin Activos', email: 'activos@test.local', password: 'Strong-secret-123', company_name: 'Activos test', accept_terms: true, demo: true,
  });
  assert.equal(auth.status, 201, JSON.stringify(auth.data));
  const { token, user } = auth.data;

  const fiscal = await request('/fixed-assets', 'POST', {
    name: 'Laptop contabilidad', code: 'AF-001', category: '2', purchase_date: '2026-02-15', purchase_cost: 12000,
    residual_value: 0, useful_life_months: 48, depreciation_method: 'fiscal',
  }, token);
  assert.equal(fiscal.status, 201, JSON.stringify(fiscal.data));
  const byLife = await request('/fixed-assets', 'POST', {
    name: 'Mobiliario', category: '3', purchase_date: '2026-06-01', purchase_cost: 12000,
    residual_value: 0, useful_life_months: 12, depreciation_method: 'useful_life',
  }, token);
  assert.equal(byLife.status, 201, JSON.stringify(byLife.data));
  const catOne = await request('/fixed-assets', 'POST', {
    name: 'Edificación menor', category: '1', purchase_date: '2026-01-01', purchase_cost: 12000,
    residual_value: 0, useful_life_months: 240, depreciation_method: 'fiscal',
  }, token);
  assert.equal(catOne.status, 201, JSON.stringify(catOne.data));

  const run = await request('/fixed-assets/depreciation/run', 'POST', { period: '2026-10' }, token);
  assert.equal(run.status, 201, JSON.stringify(run.data));
  assert.equal(run.data.posted, 3);
  assert.equal(run.data.total, 1300);
  assert.deepEqual(run.data.entries.map((e) => e.amount).sort((a, b) => a - b), [50, 250, 1000]);

  const fiscalRow = get('SELECT * FROM fixed_assets WHERE id=?', fiscal.data.id);
  const lifeRow = get('SELECT * FROM fixed_assets WHERE id=?', byLife.data.id);
  assert.equal(get('SELECT depreciated_amount FROM fixed_assets WHERE id=?', catOne.data.id).depreciated_amount, 50);
  assert.equal(fiscalRow.depreciated_amount, 250);
  assert.equal(lifeRow.depreciated_amount, 1000);
  assert.equal(fiscalRow.status, 'active');
  const entry = get("SELECT id FROM journal_entries WHERE company_id=? AND ref_type='fixed_asset_depreciation' AND ref_id=?", user.company_id, fiscal.data.id);
  const lines = [
    get('SELECT debit,credit FROM journal_lines WHERE entry_id=? AND account_id=?', entry.id, fiscal.data.expense_account_id),
    get('SELECT debit,credit FROM journal_lines WHERE entry_id=? AND account_id=?', entry.id, fiscal.data.depreciation_account_id),
  ].map((line) => ({ debit: line.debit, credit: line.credit }));
  assert.deepEqual(lines, [{ debit: 250, credit: 0 }, { debit: 0, credit: 250 }]);
  const totals = get('SELECT SUM(debit) debit, SUM(credit) credit FROM journal_lines WHERE entry_id=?', entry.id);
  assert.equal(totals.debit, totals.credit);

  const duplicate = await request('/fixed-assets/depreciation/run', 'POST', { period: '2026-10' }, token);
  assert.equal(duplicate.status, 201);
  assert.equal(duplicate.data.posted, 0);
  assert.equal(duplicate.data.skipped, 3);
  assert.equal(get('SELECT depreciated_amount FROM fixed_assets WHERE id=?', fiscal.data.id).depreciated_amount, 250);

  const annual = await request('/fixed-assets/depreciation/run', 'POST', { period: '2027' }, token);
  assert.equal(annual.status, 201, JSON.stringify(annual.data));
  assert.equal(annual.data.frequency, 'annual');
  assert.equal(get('SELECT depreciated_amount FROM fixed_assets WHERE id=?', catOne.data.id).depreciated_amount, 650);

  insert('closing_periods', { company_id: user.company_id, year: 2026, month: 11, status: 'closed' });
  const closed = await request('/fixed-assets/depreciation/run', 'POST', { period: '2026-11' }, token);
  assert.equal(closed.status, 400);
  assert.match(closed.data.error, /cerrado/);
});
