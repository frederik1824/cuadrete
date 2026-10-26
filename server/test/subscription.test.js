import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-subscription-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '0';
const { app } = await import('../src/index.js');
const { all, get, run } = await import('../src/db.js');
const { archiveEndedCycles, cycleForDate, evaluateSubscription } = await import('../src/subscription.js');

function response(resolve, reject) {
  const res = Object.create(app.response);
  Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(body) { try { resolve({ status: this.statusCode, data: JSON.parse(String(body || '{}')) }); } catch (e) { reject(e); } } });
  return res;
}
function request(method, url, token = '', body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { authorization: `Bearer ${token}`, ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    app.handle(req, response(resolve, reject), reject);
  });
}
async function register(suffix) {
  const result = await request('POST', '/auth/register', '', { name: 'Admin', email: `sub-${suffix}@test.local`, password: 'Strong-secret-123', company_name: `Empresa ${suffix}`, accept_terms: true });
  assert.equal(result.status, 201);
  return result.data;
}

const plans = [
  { code: 'free', name: 'Gratis', max_invoices: 100, max_amount: 500000, sort_order: 0 },
  { code: 'basic', name: 'Básico', max_invoices: 1000, max_amount: 3000000, sort_order: 1 },
  { code: 'pro', name: 'Profesional', max_invoices: 2000, max_amount: 7000000, sort_order: 2 },
  { code: 'advanced', name: 'Avanzado', max_invoices: null, max_amount: 12000000, sort_order: 3 },
  { code: 'custom', name: 'Personalizado', max_invoices: null, max_amount: null, sort_order: 4 },
];
const free = plans[0];

test('evaluateSubscription respeta umbrales exactos y el primer tope alcanzado', () => {
  for (const [invoices, amount, status] of [[79, 399999, 'active'], [100, 499999, 'warning'], [101, 499999, 'exceeded'], [99, 500000, 'warning'], [99, 500001, 'exceeded']]) {
    assert.equal(evaluateSubscription({ plan: free, plans, usage: { invoices, amount }, now: new Date('2026-10-15T12:00:00Z') }).status, status);
  }
  assert.equal(evaluateSubscription({ plan: free, plans, usage: { invoices: 101, amount: 1000 } }).required_plan.code, 'basic');
  assert.equal(evaluateSubscription({ plan: free, plans, usage: { invoices: 10, amount: 12000001 } }).required_plan.code, 'custom');
});

test('la semilla y GET /api/plans publican Avanzado ilimitado con el tope de monto intacto', async () => {
  const advanced = get("SELECT max_invoices, max_amount, max_users, price_usd FROM plans WHERE code='advanced'");
  assert.deepEqual({ ...advanced }, { max_invoices: null, max_amount: 12000000, max_users: null, price_usd: 300 });
  const result = await request('GET', '/public/plans');
  assert.equal(result.status, 200);
  const row = result.data.find((plan) => plan.code === 'advanced');
  assert.equal(row.max_invoices, null);
  assert.equal(row.max_users, null);
  assert.equal(row.max_amount, 12000000);
  assert.deepEqual(['free', 'basic', 'pro'].map((code) => {
    const plan = result.data.find((item) => item.code === code);
    return [plan.max_users, plan.max_invoices];
  }), [[2, 100], [5, 1000], [15, 2000]]);
});

test('el consumo es acumulado: no hay reinicio mensual (la ventana empieza en el registro y no termina)', () => {
  assert.deepEqual(cycleForDate('2026-01-17', new Date('2027-06-01T12:00:00Z')), { start: '2026-01-17', end: null, next_cycle_start: null });
  assert.equal(cycleForDate('2024-01-31', new Date('2030-02-28T12:00:00Z')).start, '2024-01-31');
  assert.equal(archiveEndedCycles(new Date('2030-01-01T00:00:00Z')), 0);
});

test('warning, exceeded y readonly usan reloj inyectable y período de gracia de siete días', () => {
  const start = new Date('2026-10-01T00:00:00Z');
  const exceeded = evaluateSubscription({ plan: free, plans, usage: { invoices: 101, amount: 0 }, now: start });
  assert.equal(exceeded.status, 'exceeded');
  assert.equal(exceeded.grace_until, '2026-10-08T00:00:00.000Z');
  assert.equal(evaluateSubscription({ plan: free, plans, usage: { invoices: 101, amount: 0 }, exceeded_at: exceeded.exceeded_at, grace_until: exceeded.grace_until, now: new Date('2026-10-08T00:00:00Z') }).status, 'readonly');
  assert.equal(evaluateSubscription({ plan: free, plans, usage: { invoices: 0, amount: 0 }, now: start }).status, 'active');
});

test('consumo por creación cuenta anuladas, excluye borradores y otros tipos, y se aísla por empresa', async (t) => {
  const a = await register('a');
  const b = await register('b');
  const cid = a.user.company_id;
  const contact = get('SELECT id FROM contacts WHERE company_id=? ORDER BY id LIMIT 1', cid);
  const initialSummary = await request('GET', '/subscription', a.token);
  const creationDate = `${initialSummary.data.cycle.start}T12:00:00Z`;
  run("INSERT INTO sales_docs (company_id, doc_type, contact_id, date, created_at, status, total) VALUES (?, 'invoice', ?, '2020-01-01', ?, 'void', 125)", cid, contact.id, creationDate);
  run("INSERT INTO sales_docs (company_id, doc_type, contact_id, date, created_at, status, total) VALUES (?, 'invoice', ?, '2026-10-03', ?, 'draft', 500)", cid, contact.id, creationDate);
  run("INSERT INTO sales_docs (company_id, doc_type, contact_id, date, created_at, status, total) VALUES (?, 'credit_note', ?, '2026-10-03', ?, 'open', 900)", cid, contact.id, creationDate);
  const summary = await request('GET', '/subscription', a.token);
  assert.equal(summary.status, 200);
  assert.equal(summary.data.usage.invoices, 1);
  assert.equal(summary.data.usage.amount, 125);
  const bSummary = await request('GET', '/subscription', b.token);
  assert.equal(bSummary.data.usage.invoices, 0);
  assert.equal((await request('GET', '/subscription/history', b.token)).data.length, 0);
});

test('solo lectura conserva consultas y exenciones de auth', async (t) => {
  const account = await register('archive');
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const cid = account.user.company_id;
  const sub = get('SELECT cycle_anchor_date FROM subscriptions WHERE company_id=?', cid);
  const anchor = sub.cycle_anchor_date;
  assert.equal(cycleForDate(anchor).start, anchor);
  run("UPDATE subscriptions SET status='suspended' WHERE company_id=?", cid);
  assert.equal((await request('GET', '/subscription', account.token)).status, 200);
  assert.equal((await request('POST', '/sales/invoices', account.token, {})).status, 403);
  assert.equal((await request('GET', '/auth/me', account.token)).status, 200);
  assert.equal((await request('GET', '/subscription/plans', account.token)).status, 200);
});

test('las facturas de meses anteriores siguen contando hacia el tope del plan (sin reinicio)', async (t) => {
  const account = await register('acumulado');
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const cid = account.user.company_id;
  const contact = get('SELECT id FROM contacts WHERE company_id=? ORDER BY id LIMIT 1', cid);
  const anchor = get('SELECT cycle_anchor_date a FROM subscriptions WHERE company_id=?', cid).a;
  // 60 facturas «de hace meses» (después del registro) + 41 recientes = 101 acumuladas > 100 del plan Gratis
  for (let i = 0; i < 60; i++) run("INSERT INTO sales_docs (company_id, doc_type, contact_id, date, created_at, status, total) VALUES (?, 'invoice', ?, ?, ?, 'open', 10)", cid, contact.id, anchor, `${anchor}T09:00:00Z`);
  const later = new Date(Date.now() + 120 * 86400000).toISOString();
  for (let i = 0; i < 41; i++) run("INSERT INTO sales_docs (company_id, doc_type, contact_id, date, created_at, status, total) VALUES (?, 'invoice', ?, ?, ?, 'open', 10)", cid, contact.id, later.slice(0, 10), later);
  const summary = await request('GET', '/subscription', account.token);
  assert.equal(summary.data.usage.invoices, 101);
  assert.equal(summary.data.status, 'exceeded');
  assert.equal(summary.data.cycle.end, null);
  assert.equal(summary.data.next_cycle_start, null);
});
