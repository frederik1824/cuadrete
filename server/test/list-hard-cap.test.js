import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { performance } from 'node:perf_hooks';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-list-hard-cap-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.BACKUP_DIR = path.join(tempDir, 'backups');
process.env.LIST_HARD_CAP = '20';
process.env.API_LIMIT_PER_MINUTE = '100000';
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');
const db = await import('../src/db.js');
const { today } = await import('../src/lib.js');
process.once('exit', () => { try { rmSync(tempDir, { recursive: true, force: true }); } catch {} });

function response(resolve, reject) {
  const res = Object.create(app.response);
  Object.assign(res, {
    statusCode: 200, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    removeHeader(name) { delete this.headers[name]; },
    writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
    write() {},
    end(chunk) {
      const raw = String(chunk || '');
      try { resolve({ status: this.statusCode, headers: this.headers, raw, data: JSON.parse(raw || 'null') }); }
      catch (error) { reject(error); }
    },
  });
  return res;
}
function request(method, url, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    app.handle(req, response(resolve, reject), reject);
  });
}
async function register(suffix) {
  const result = await request('POST', '/auth/register', '', { name: 'Admin', email: `cap-${suffix}@test.local`, password: 'Strong-secret-123', company_name: `Cap ${suffix}`, accept_terms: true, demo: true });
  assert.equal(result.status, 201);
  return result.data;
}
function seedDoc(table, cid, contact, number, kind = 'invoice') {
  if (table === 'sales_docs') return insert(table, { company_id: cid, doc_type: kind, number: `B${number}`, contact_id: contact, date: '2025-01-01', due_date: '2025-02-01', status: 'open', subtotal: 100, tax: 18, total: 118, paid: 0 });
  if (table === 'purchase_docs') return insert(table, { company_id: cid, doc_type: 'bill', number, ncf: `B${number}`, contact_id: contact, date: '2025-01-01', due_date: '2025-02-01', status: 'open', subtotal: 100, tax: 18, total: 118, paid: 0 });
  const account = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', cid).id;
  return insert(table, { company_id: cid, direction: 'in', number, contact_id: contact, account_id: account, date: '2025-01-01', amount: 100, status: 'posted', method: 'cash', kind: 'payment' });
}

test('hard cap de colecciones, paginación, informes completos y aislamiento', async (t) => {
  const originalCap = process.env.LIST_HARD_CAP;
  const a = await register('a');
  const b = await register('b');
  const cid = a.user.company_id;
  const contact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cid).id;
  const provider = get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1', cid).id;
  const urls = [
    ['/sales/invoice?q=HC-S', 'sales_docs', 'invoice', contact],
    ['/purchases/bill?q=HC-P', 'purchase_docs', 'bill', provider],
    ['/payments/in?q=HC-M', 'payments', 'payment', contact],
  ];
  for (let i = 0; i < 50; i++) {
    seedDoc('sales_docs', cid, contact, `HC-S-${i}`, 'invoice');
    seedDoc('purchase_docs', cid, provider, `HC-P-${i}`);
    seedDoc('payments', cid, contact, `HC-M-${i}`);
    insert('contacts', { company_id: cid, name: `HC-Contact-${String(i).padStart(2, '0')}`, is_client: 1 });
    insert('items', { company_id: cid, type: 'product', name: `HC-Item-${String(i).padStart(2, '0')}`, reference: `HC-Item-${i}`, price: 10 });
  }
  for (let i = 0; i < 10; i++) {
    seedDoc('sales_docs', cid, contact, `TEN-S-${i}`, 'invoice');
    seedDoc('purchase_docs', cid, provider, `TEN-P-${i}`);
    seedDoc('payments', cid, contact, `TEN-M-${i}`);
    insert('contacts', { company_id: cid, name: `TEN-Contact-${i}`, is_client: 1 });
    insert('items', { company_id: cid, type: 'product', name: `TEN-Item-${i}`, reference: `TEN-Item-${i}`, price: 10 });
  }

  let warnings = 0;
  const originalWarn = console.warn;
  console.warn = (...args) => { if (String(args[0]).startsWith('[pagination] truncated')) warnings++; };
  try {
    const paths = [urls[0][0], urls[1][0], urls[2][0], '/contacts?q=HC-Contact', '/items?q=HC-Item'];
    const capped = [];
    for (const url of paths) {
      const result = await request('GET', url, a.token);
      capped.push(result);
      assert.equal(result.status, 200, url);
      assert.equal(result.data.length, 20, url);
      assert.equal(result.headers['X-Total-Count'], '50', url);
      assert.equal(result.headers['X-Truncated'], 'true', url);
      assert.equal(result.headers['Access-Control-Expose-Headers'], 'X-Total-Count, X-Truncated', url);
    }
    assert.equal(warnings, 5, 'cada ruta avisa una vez en el período');
    for (const url of paths) await request('GET', url, a.token);
    assert.equal(warnings, 5, 'el aviso de ruta/empresa se limita a una vez por hora');

    for (const url of ['/sales/invoice?q=TEN-S', '/purchases/bill?q=TEN-P', '/payments/in?q=TEN-M', '/contacts?q=TEN-Contact', '/items?q=TEN-Item']) {
      const result = await request('GET', url, a.token);
      assert.equal(result.data.length, 10, url);
      assert.equal(result.headers['X-Truncated'], undefined, url);
    }
    for (const url of ['/sales/invoice?q=HC-S', '/purchases/bill?q=HC-P', '/payments/in?q=HC-M', '/contacts?q=HC-Contact', '/items?q=HC-Item']) {
      const page = await request('GET', `${url}&limit=15&offset=10`, a.token);
      assert.equal(page.data.length, 15, url);
      assert.equal(page.headers['X-Total-Count'], '50', url);
      assert.equal(page.headers['X-Truncated'], undefined, url);
    }

    const isolation = await request('GET', '/sales/invoice', b.token);
    assert.equal(isolation.data.length, 0);
    assert.equal(isolation.headers['X-Truncated'], undefined);
    const bContact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', b.user.company_id).id;
    for (let i = 0; i < 5; i++) seedDoc('sales_docs', b.user.company_id, bContact, `B-OWN-${i}`, 'invoice');
    const bResult = await request('GET', '/sales/invoice', b.token);
    assert.equal(bResult.data.length, 5);
    assert.equal(bResult.data.every((row) => row.number.includes('B-OWN-')), true);
    assert.equal(bResult.headers['X-Truncated'], undefined);
    for (let i = 5; i < 25; i++) seedDoc('sales_docs', b.user.company_id, bContact, `B-OWN-${i}`, 'invoice');
    const bCapped = await request('GET', '/sales/invoice', b.token);
    assert.equal(bCapped.data.length, 20);
    assert.equal(bCapped.headers['X-Total-Count'], '25');
    assert.equal(bCapped.headers['X-Truncated'], 'true');
    assert.equal(bCapped.data.every((row) => row.number.includes('B-OWN-')), true);
    assert.equal(warnings, 6, 'la frecuencia de aviso se aísla por empresa');

    // Env inválido cae a los topes por defecto (1.000 documentos / 10.000 contactos e ítems).
    for (const invalid of ['0', '-5', 'abc']) {
      process.env.LIST_HARD_CAP = invalid;
      const defaultDocs = await request('GET', '/sales/invoice?q=HC-S', a.token);
      const defaultContacts = await request('GET', '/contacts?q=HC-Contact', a.token);
      const defaultItems = await request('GET', '/items?q=HC-Item', a.token);
      assert.equal(defaultDocs.data.length, 50, invalid);
      assert.equal(defaultDocs.headers['X-Truncated'], undefined, invalid);
      assert.equal(defaultContacts.data.length, 50, invalid);
      assert.equal(defaultContacts.headers['X-Truncated'], undefined, invalid);
      assert.equal(defaultItems.data.length, 50, invalid);
      assert.equal(defaultItems.headers['X-Truncated'], undefined, invalid);
    }
    process.env.LIST_HARD_CAP = originalCap;

    const receivables = await request('GET', '/reports/receivables', a.token);
    const receivablesAgain = await request('GET', '/reports/receivables', a.token);
    assert.equal(receivables.raw, receivablesAgain.raw, 'respuesta completa idéntica en llamadas sin limit');
    assert.equal(receivables.raw, JSON.stringify(baselineAging(cid, 'sales_docs', "('invoice','sales_debit_note')")), 'receivables coincide byte a byte con la consulta de HEAD');
    assert.equal(receivables.data.length, 60);
    assert.equal(receivables.headers['X-Truncated'], undefined);
    const receivablePage = await request('GET', '/reports/receivables?limit=15&offset=10', a.token);
    assert.equal(receivablePage.data.length, 15);
    assert.equal(receivablePage.headers['X-Total-Count'], '60');
    const payables = await request('GET', '/reports/payables', a.token);
    assert.equal(payables.raw, JSON.stringify(baselineAging(cid, 'purchase_docs', "('bill')")), 'payables coincide byte a byte con la consulta de HEAD');
    assert.equal(payables.data.length, 60);
    assert.equal(payables.headers['X-Truncated'], undefined);
    const payablePage = await request('GET', '/reports/payables?limit=15&offset=10', a.token);
    assert.equal(payablePage.data.length, 15);
    assert.equal(payablePage.headers['X-Total-Count'], '60');

    for (const url of [
      '/reports/dgii-606?from=2025-01-01&to=2026-12-31',
      '/reports/dgii-607?from=2025-01-01&to=2026-12-31',
      '/reports/income-statement?from=2025-01-01&to=2026-12-31',
    ]) {
      const report = await request('GET', url, a.token);
      assert.equal(report.status, 200, url);
      assert.equal(report.headers['X-Truncated'], undefined, url);
      if (url.includes('dgii-606') || url.includes('dgii-607')) assert.ok(report.data.length > 20, `${url} completo sobre el tope`);
    }

    // Regresión byte a byte bajo el tope: las consultas sin limit mantienen su orden/cuerpo.
    // Las formas SELECT y ORDER BY son las mismas que HEAD; en HEAD no había LIMIT para estos tamaños.
    const smallBody = await request('GET', '/sales/invoice?q=TEN-S', a.token);
    const expectedBody = JSON.stringify(getSmallSales(cid, contact));
    assert.equal(smallBody.raw, expectedBody);
  } finally {
    console.warn = originalWarn;
    process.env.LIST_HARD_CAP = originalCap;
  }
});

test('medición de listas con conjuntos temporales de 5.000/20.000 facturas y 20.000 contactos', async () => {
  process.env.LIST_HARD_CAP = 'invalid'; // activa los defaults de producción: 1.000 documentos, 10.000 contactos
  const account = await register('benchmark');
  const cid = account.user.company_id;
  const contact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cid).id;
  const provider = get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1', cid).id;
  const bank = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', cid).id;
  for (let i = 0; i < 1100; i++) {
    insert('purchase_docs', { company_id: cid, doc_type: 'bill', number: `BM-P-${String(i).padStart(4, '0')}`, ncf: `B${i}`, contact_id: provider, date: '2025-01-01', due_date: '2025-02-01', status: 'open', subtotal: 100, tax: 18, total: 118, paid: 0 });
    insert('payments', { company_id: cid, direction: 'in', number: `BM-M-${String(i).padStart(4, '0')}`, contact_id: contact, account_id: bank, date: '2025-01-01', amount: 100, status: 'posted', method: 'cash', kind: 'payment' });
  }
  const purchaseList = await measureRequest('/purchases/bill?q=BM-P-', account.token);
  const paymentList = await measureRequest('/payments/in?q=BM-M-', account.token);
  assert.equal(purchaseList.rows, 1000);
  assert.equal(paymentList.rows, 1000);
  assert.equal(purchaseList.total, '1100');
  assert.equal(paymentList.total, '1100');
  assert.equal(purchaseList.truncated, 'true');
  assert.equal(paymentList.truncated, 'true');
  console.log(`PM-D6 default purchase cap: rows=${purchaseList.rows}, total=1100, bytes=${purchaseList.bytes}, ms=${purchaseList.ms.toFixed(2)}`);
  console.log(`PM-D6 default payment cap: rows=${paymentList.rows}, total=1100, bytes=${paymentList.bytes}, ms=${paymentList.ms.toFixed(2)}`);
  const number = 20000;
  for (let i = 0; i < number; i++) {
    insert('sales_docs', { company_id: cid, doc_type: 'invoice', number: `BM-${String(i).padStart(5, '0')}`, contact_id: contact, date: '2025-01-01', due_date: '2025-02-01', status: 'open', subtotal: 100, tax: 18, total: 118, paid: 0 });
    insert('contacts', { company_id: cid, name: `BM-Contact-${String(i).padStart(5, '0')}`, is_client: 1 });
    if (i === 4999) {
      const fiveKSales = benchmarkSales(cid);
      const fiveKContacts = benchmarkContacts(cid);
      console.log(`PM-D6 benchmark baseline 5k sales: rows=${fiveKSales.length}, bytes=${Buffer.byteLength(JSON.stringify(fiveKSales))}, ms=${fiveKSales.ms.toFixed(2)}`);
      const afterSales = await measureRequest(`/sales/invoice?q=BM-`, account.token);
      console.log(`PM-D6 benchmark after 5k sales: rows=${afterSales.rows}, bytes=${afterSales.bytes}, ms=${afterSales.ms.toFixed(2)}`);
      const afterContacts = await measureRequest('/contacts?q=BM-Contact', account.token);
      console.log(`PM-D6 benchmark after 5k contacts: rows=${afterContacts.rows}, bytes=${afterContacts.bytes}, ms=${afterContacts.ms.toFixed(2)}`);
      console.log(`PM-D6 benchmark baseline 5k contacts: rows=${fiveKContacts.length}, bytes=${Buffer.byteLength(JSON.stringify(fiveKContacts))}, ms=${fiveKContacts.ms.toFixed(2)}`);
    }
  }
  const twentyKSales = benchmarkSales(cid);
  const twentyKContacts = benchmarkContacts(cid);
  console.log(`PM-D6 benchmark baseline 20k sales: rows=${twentyKSales.length}, bytes=${Buffer.byteLength(JSON.stringify(twentyKSales))}, ms=${twentyKSales.ms.toFixed(2)}`);
  const afterSales = await measureRequest('/sales/invoice?q=BM-', account.token);
  console.log(`PM-D6 benchmark after 20k sales: rows=${afterSales.rows}, bytes=${afterSales.bytes}, ms=${afterSales.ms.toFixed(2)}`);
  console.log(`PM-D6 benchmark baseline 20k contacts: rows=${twentyKContacts.length}, bytes=${Buffer.byteLength(JSON.stringify(twentyKContacts))}, ms=${twentyKContacts.ms.toFixed(2)}`);
  const afterContacts = await measureRequest('/contacts?q=BM-Contact', account.token);
  console.log(`PM-D6 benchmark after 20k contacts: rows=${afterContacts.rows}, bytes=${afterContacts.bytes}, ms=${afterContacts.ms.toFixed(2)}`);
  assert.equal(afterSales.rows, 1000);
  assert.equal(afterContacts.rows, 10000);
  process.env.LIST_HARD_CAP = '20';
});

function getSmallSales(companyId, contactId) {
  const { all } = requireDb;
  return all(`SELECT d.id, d.opening_batch_id, d.number, d.date, d.due_date, d.status, d.total, d.paid, d.tax, d.subtotal, d.contact_id,
      c.name contact_name, c.identification contact_identification, ROUND(d.total-d.paid,2) balance,
      (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') credit_total
    FROM sales_docs d JOIN contacts c ON c.id=d.contact_id WHERE d.company_id=? AND d.doc_type=? AND (d.number LIKE ? OR c.name LIKE ? OR c.identification LIKE ?)
    ORDER BY d.date DESC, d.id DESC`, companyId, 'invoice', '%TEN-S%', '%TEN-S%', '%TEN-S%');
}
function baselineAging(companyId, table, typesSql) {
  const t = today();
  return db.all(`SELECT d.id, d.number, ${table === 'purchase_docs' ? 'd.ncf,' : ''} d.date, d.due_date, d.total, d.paid,
       ROUND(d.total-d.paid,2) balance, c.name contact_name, c.id contact_id,
       CAST(julianday(?) - julianday(d.due_date) AS INTEGER) days_overdue
     FROM ${table} d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type IN ${typesSql} AND d.status='open' ORDER BY c.name, d.due_date`, t, companyId);
}
const requireDb = db;

function benchmarkSales(companyId) {
  const start = performance.now();
  const rows = db.all(`SELECT d.id, d.number, d.date, d.due_date, d.status, d.total, d.paid, d.tax, d.subtotal, d.contact_id,
      c.name contact_name, c.identification contact_identification, ROUND(d.total-d.paid,2) balance,
      (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') credit_total
    FROM sales_docs d JOIN contacts c ON c.id=d.contact_id WHERE d.company_id=? AND d.doc_type='invoice' AND d.number LIKE 'BM-%'
    ORDER BY d.date DESC, d.id DESC LIMIT 1000`, companyId);
  JSON.stringify(rows);
  rows.ms = performance.now() - start;
  return rows;
}
function benchmarkContacts(companyId) {
  const start = performance.now();
  const rows = db.all(`SELECT c.*,
      (SELECT COALESCE(SUM(total-paid),0) FROM sales_docs WHERE contact_id=c.id AND doc_type IN ('invoice','sales_debit_note') AND status='open') receivable,
      (SELECT COALESCE(SUM(total-paid),0) FROM purchase_docs WHERE contact_id=c.id AND doc_type='bill' AND status='open') payable
    FROM contacts c WHERE c.company_id=? AND c.name LIKE 'BM-Contact%'
    ORDER BY c.name`, companyId);
  JSON.stringify(rows);
  rows.ms = performance.now() - start;
  return rows;
}
async function measureRequest(url, token) {
  const start = performance.now();
  const result = await request('GET', url, token);
  return { rows: result.data.length, bytes: Buffer.byteLength(result.raw), ms: performance.now() - start, total: result.headers['X-Total-Count'], truncated: result.headers['X-Truncated'] };
}
