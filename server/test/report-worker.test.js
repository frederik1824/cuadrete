import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { serializeRows } from '../src/reports/heavy-queries.js';

const dir = mkdtempSync(path.join(tmpdir(), 'report-worker-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
delete process.env.REPORT_WORKER_HEAP_MB;
const { app } = await import('../src/index.js');
const { get, insert, db } = await import('../src/db.js');
const { createReportPool } = await import('../src/reports/report-pool.js');
const { HttpError } = await import('../src/lib.js');
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

async function call(url, method = 'GET', body, token) {
  return await new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method, url: `/api${url}`, headers: { ...(body ? { 'content-type': 'application/json', 'content-length': String(bytes.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; },
      removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); },
      write() {}, end(chunk) { resolve({ response: { status: this.statusCode, headers: { get: (k) => this.headers[k.toLowerCase()] } }, text: String(chunk ?? '') }); },
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

let tenantA, tenantB;
async function register(label) {
  const response = await call('/auth/register', 'POST', {
    name: 'Admin', email: `worker-${label}@test.local`, password: 'Strong-secret-123',
    company_name: `Worker ${label}`, accept_terms: true, demo: true,
  });
  assert.equal(response.response.status, 201, response.text);
  const { token, user } = JSON.parse(response.text);
  const cid = user.company_id;
  const contact = insert('contacts', { company_id: cid, name: `Contacto ${label} <>&`, identification: label === 'a' ? '131793916' : '101010632', id_type: 'RNC', is_client: 1, is_provider: 1 });
  return { token, cid, contact, sales: [], purchases: [], numbers: [] };
}
function seed(tenant) {
  const { cid, contact } = tenant;
  let invoice, bill;
  for (const [index, type, status, prefix] of [
    [0, 'invoice', 'open', 'B01'], [1, 'invoice', 'closed', 'E31'],
    [2, 'credit_note', 'open', 'B04'], [3, 'sales_debit_note', 'open', 'E33'],
    [4, 'invoice', 'void', 'B01'], [5, 'invoice', 'draft', 'E31'],
  ]) {
    const number = `${prefix}${cid}${String(index).padStart(8, '0')}`;
    const id = insert('sales_docs', {
      company_id: cid, contact_id: contact, doc_type: type, number, date: '2026-03-15', due_date: '2026-03-30',
      status, subtotal: 100.005, discount: 10.01, tax: 16.2, total: 106.195, paid: index,
      related_id: index === 2 || index === 3 ? invoice : null, payment_method: index % 2 ? 'cash' : 'credit', void_reason: status === 'void' ? 'Prueba' : null,
    });
    invoice ??= id; tenant.sales.push(id); tenant.numbers.push(number);
  }
  for (const [index, type, status] of [[0, 'bill', 'open'], [1, 'debit_note', 'open'], [2, 'minor_expense', 'open'], [3, 'bill', 'void'], [4, 'bill', 'draft'], [5, 'bill', 'open']]) {
    const ncf = `B11${cid}${String(index).padStart(8, '0')}`;
    const id = insert('purchase_docs', {
      company_id: cid, contact_id: contact, doc_type: type, number: `P-${cid}-${index}`, ncf,
      date: '2026-03-16', due_date: '2026-03-31', status, subtotal: 100.005, discount: 10.01, tax: 16.2, total: 106.195, paid: index,
      related_id: index === 1 ? bill : null, itbis_withheld: 1.25, isr_withheld: 2.5,
    });
    bill ??= id; tenant.purchases.push(id); tenant.numbers.push(ncf);
    const category = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1', cid);
    insert('purchase_doc_lines', { doc_id: id, category_id: category.id, description: 'Servicio', quantity: 1, price: 50, subtotal: 50, tax_amount: 9, total: 59 });
    insert('doc_retentions', { doc_kind: 'purchase', doc_id: id, name: 'Honorarios', type: 'ISR', percentage: 10, base: 25, amount: 2.5 });
  }
}

test('cinco reportes: equivalencia byte a byte por API, cabeceras, paginación y aislamiento', async () => {
  tenantA = await register('a'); tenantB = await register('b');
  seed(tenantA); seed(tenantB);
  // Más de 200 pendientes: sin limit debe entregarse el arreglo completo.
  for (let i = 0; i < 201; i++) {
    for (const [table, type, ids] of [['sales_docs', 'invoice', tenantA.sales], ['purchase_docs', 'bill', tenantA.purchases]]) {
      ids.push(insert(table, {
        company_id: tenantA.cid, contact_id: tenantA.contact, doc_type: type,
        number: `COMPLETE-${i}`, date: '2026-03-15', due_date: '2026-03-30',
        status: 'open', subtotal: 1, total: 1,
      }));
    }
  }
  for (const tenant of [tenantA, tenantB]) {
    const other = tenant === tenantA ? tenantB : tenantA;
    for (const name of ['receivables', 'payables', 'dgii-606', 'dgii-607', 'dgii-608']) {
      const pages = ['receivables', 'payables'].includes(name) ? ['', '&limit=1&offset=1', '&limit=bad&offset=-2', '&limit=200&offset=999999'] : [''];
      for (const page of pages) {
        const url = `/reports/${name}?from=2026-03-01&to=2026-03-31${page}`;
        process.env.REPORT_WORKER = 'off';
        const inline = await call(url, 'GET', undefined, tenant.token);
        process.env.REPORT_WORKER = 'on';
        const worker = await call(url, 'GET', undefined, tenant.token);
        assert.equal(worker.response.status, 200, worker.text);
        assert.equal(worker.response.status, inline.response.status);
        assert.equal(worker.text, inline.text, `${name}${page}`);
        for (const header of ['x-total-count', 'access-control-expose-headers', 'content-type', 'content-length', 'etag']) {
          assert.equal(worker.response.headers.get(header), inline.response.headers.get(header), header);
        }
        if (page) {
          assert.match(worker.response.headers.get('x-total-count'), /^\d+$/);
          assert.equal(worker.response.headers.get('access-control-expose-headers'), 'X-Total-Count');
        } else assert.equal(worker.response.headers.get('x-total-count'), undefined);
        const rows = JSON.parse(worker.text);
        if (!page) {
          assert.ok(rows.length > 0, name);
          if (tenant === tenantA && ['receivables', 'payables'].includes(name)) assert.ok(rows.length > 200);
        }
        for (const row of rows) {
          assert.ok(!other.sales.includes(row.id) || name !== 'receivables');
          assert.ok(!other.purchases.includes(row.id) || name !== 'payables');
          assert.notEqual(row.contact_id, other.contact);
          assert.ok(!other.numbers.includes(row.ncf));
        }
      }
    }
  }
});

test('el worker ve inmediatamente una factura creada por la API', async () => {
  const template = insert('number_templates', { company_id: tenantA.cid, name: 'Worker fiscal', doc_type: 'invoice', prefix: 'B01', is_fiscal: 1 });
  const response = await call('/sales/invoice', 'POST', {
    contact_id: tenantA.contact, template_id: template, date: '2026-03-20', due_date: '2026-04-20',
    lines: [{ description: 'Factura inmediata', quantity: 1, price: 321.45 }],
  }, tenantA.token);
  assert.equal(response.response.status, 201, response.text);
  const invoice = JSON.parse(response.text);
  const report = await call('/reports/dgii-607?from=2026-03-01&to=2026-03-31', 'GET', undefined, tenantA.token);
  assert.equal(report.response.status, 200, report.text);
  assert.ok(JSON.parse(report.text).some((row) => row.ncf === invoice.number), response.text);
});

test('mfaKey deriva una vez por valor y recalcula al cambiar la clave', async (t) => {
  const oldKey = process.env.MFA_ENCRYPTION_KEY;
  t.after(() => { if (oldKey === undefined) delete process.env.MFA_ENCRYPTION_KEY; else process.env.MFA_ENCRYPTION_KEY = oldKey; });
  const original = crypto.scryptSync;
  const spy = t.mock.method(crypto, 'scryptSync', (...args) => original(...args));
  process.env.MFA_ENCRYPTION_KEY = 'worker-mfa-test-a';
  for (let i = 0; i < 2; i++) {
    const response = await call('/auth/mfa/setup', 'POST', {}, tenantA.token);
    assert.equal(response.response.status, 200, response.text);
  }
  assert.equal(spy.mock.callCount(), 1);
  process.env.MFA_ENCRYPTION_KEY = 'worker-mfa-test-b';
  const response = await call('/auth/mfa/setup', 'POST', {}, tenantA.token);
  assert.equal(response.response.status, 200, response.text);
  assert.equal(spy.mock.callCount(), 2);
});

test('lista blanca y cid inválido se rechazan antes de consultar', async (t) => {
  // Sin tablas: si se consulta, falla con el error de consulta, no el de validación.
  const emptyPath = path.join(dir, 'empty.db');
  new DatabaseSync(emptyPath).close();
  const worker = new Worker(new URL('../src/reports/report-worker.js', import.meta.url), { workerData: { dbPath: emptyPath } });
  t.after(() => worker.terminate());
  let jobId = 0;
  async function send(name, params) {
    const response = new Promise((resolve, reject) => {
      const onError = (error) => { worker.off('message', onMessage); reject(error); };
      const onMessage = (message) => { worker.off('error', onError); resolve(message); };
      worker.once('message', onMessage); worker.once('error', onError);
    });
    worker.postMessage({ jobId: ++jobId, name, params });
    return response;
  }
  for (const name of ['unknown', 'toString', '__proto__']) {
    assert.equal((await send(name, { cid: 1 })).error, 'Solicitud de reporte inválida.');
  }
  for (const cid of [0, -1, 1.2, '1', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await send('dgii-607', { cid })).error, 'Solicitud de reporte inválida.');
  }
  assert.equal((await send('dgii-607', { cid: 1 })).error, 'No se pudo generar el reporte.');
});

const fixtureUrl = new URL('./fixtures/report-worker-faults.js', import.meta.url);
function fixturePool(t, options = {}) {
  const pool = createReportPool({ workerUrl: fixtureUrl, workers: 1, timeoutMs: 5000, ...options });
  t.after(() => pool.close());
  return pool;
}
function fails(status, retry = false) {
  return (error) => {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, status);
    assert.doesNotMatch(error.message, /PRIVATE|SQL|password|database|Error:/);
    if (retry) assert.equal(error.retryAfter, 5);
    return true;
  };
}
test('pool: caída da 500 y el siguiente trabajo funciona', async (t) => {
  const pool = fixturePool(t);
  await assert.rejects(pool.run('crash', { cid: 1 }), fails(500));
  assert.equal((await pool.run('ok', { cid: 1 })).json, '[{"cid":1}]');
  await assert.rejects(pool.run('error', { cid: 1 }), fails(500));
});
test('pool: cuelgue vence con 503 y el siguiente trabajo funciona', async (t) => {
  const pool = fixturePool(t, { timeoutMs: 500 });
  await assert.rejects(pool.run('hang', { cid: 1 }), fails(503));
  assert.equal((await pool.run('ok', { cid: 1 })).json, '[{"cid":1}]');
});
function holdTermination(t, count, reject = false) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const original = Worker.prototype.terminate;
  const spy = t.mock.method(Worker.prototype, 'terminate', function () {
    if (count-- <= 0) return original.call(this);
    return gate.then(() => original.call(this)).then((code) => {
      if (reject) throw new Error('termination rejected');
      return code;
    });
  });
  t.after(release);
  return { release, spy };
}
for (const size of [1, 2]) {
  test(`pool: terminación pendiente respeta capacidad ${size} y luego atiende la cola`, async (t) => {
    const { release, spy } = holdTermination(t, size);
    const pool = fixturePool(t, { workers: size, timeoutMs: 1000, queueMax: 1 });
    const postMessage = Worker.prototype.postMessage;
    t.mock.method(Worker.prototype, 'postMessage', function (...args) {
      const { live, terminating } = pool.stats();
      assert.ok(live + terminating <= size);
      return postMessage.apply(this, args);
    });
    await Promise.all(Array.from({ length: size }, (_, cid) =>
      assert.rejects(pool.run('hang', { cid }), fails(503))));
    assert.equal(spy.mock.callCount(), size);
    assert.deepEqual(pool.stats(), { live: 0, terminating: size, queued: 0 });
    const next = pool.run('ok', { cid: 10 });
    assert.deepEqual(pool.stats(), { live: 0, terminating: size, queued: 1 });
    await assert.rejects(pool.run('ok', { cid: 11 }), fails(503, true));
    // Modificar la instantánea no modifica los contadores del pool.
    pool.stats().terminating = 0;
    assert.equal(pool.stats().terminating, size);
    release();
    assert.equal((await next).json, '[{"cid":10}]');
    await pool.close();
    assert.deepEqual(pool.stats(), { live: 0, terminating: 0, queued: 0 });
  });
}
test('pool: la cola vence durante la terminación y close espera a todos los workers', async (t) => {
  const { release } = holdTermination(t, 1);
  const pool = fixturePool(t, { timeoutMs: 100 });
  await assert.rejects(pool.run('hang', { cid: 1 }), fails(503));
  await assert.rejects(pool.run('ok', { cid: 2 }), fails(503));
  assert.deepEqual(pool.stats(), { live: 0, terminating: 1, queued: 0 });
  let closed = false;
  const closing = pool.close().then(() => { closed = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, false);
  release();
  await closing;
  assert.deepEqual(pool.stats(), { live: 0, terminating: 0, queued: 0 });
});
test('pool: terminate rechazado libera capacidad y atiende el siguiente trabajo', async (t) => {
  const { release } = holdTermination(t, 1, true);
  const pool = fixturePool(t, { timeoutMs: 1000 });
  await assert.rejects(pool.run('hang', { cid: 1 }), fails(503));
  const next = pool.run('ok', { cid: 2 });
  assert.deepEqual(pool.stats(), { live: 0, terminating: 1, queued: 1 });
  release();
  assert.equal((await next).json, '[{"cid":2}]');
  assert.equal(pool.stats().terminating, 0);
});
test('pool: cola llena da 503 y Retry-After', async (t) => {
  const pool = fixturePool(t, { queueMax: 1 });
  const first = pool.run('ok', { cid: 1, delay: 100 });
  const second = pool.run('ok', { cid: 2 });
  await assert.rejects(pool.run('ok', { cid: 3 }), fails(503, true));
  await Promise.all([first, second]);
});
test('pool: el tope por defecto acepta 8 trabajos por empresa y el noveno da 429', async (t) => {
  const oldCompanyMax = process.env.REPORT_COMPANY_MAX;
  delete process.env.REPORT_COMPANY_MAX;
  t.after(() => {
    if (oldCompanyMax === undefined) delete process.env.REPORT_COMPANY_MAX;
    else process.env.REPORT_COMPANY_MAX = oldCompanyMax;
  });
  const pool = fixturePool(t, { queueMax: 32, timeoutMs: 60000 });
  const pending = Array.from({ length: 8 }, () => pool.run('hang', { cid: 1 }).catch((error) => error));
  await assert.rejects(pool.run('hang', { cid: 1 }), fails(429, true));
  await pool.close();
  for (const error of await Promise.all(pending)) {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 503);
    assert.equal(error.message, 'El servicio de reportes no está disponible.');
  }
});
test('pool: tope por empresa da 429 y permite atender otra empresa', async (t) => {
  const pool = fixturePool(t, { companyMax: 2 });
  const first = pool.run('ok', { cid: 1, delay: 100 });
  const second = pool.run('ok', { cid: 1 });
  await assert.rejects(pool.run('ok', { cid: 1 }), fails(429, true));
  const other = pool.run('ok', { cid: 2 });
  assert.equal((await other).json, '[{"cid":2}]');
  await Promise.all([first, second]);
});

function seedVolume(tenant, count) {
  const statement = db.prepare(`INSERT INTO sales_docs
    (company_id, contact_id, doc_type, number, date, due_date, status, subtotal, total, payment_method)
    VALUES (?, ?, 'invoice', ?, '2026-03-15', '2026-03-30', 'open', 100, 100, 'credit')`);
  db.exec('BEGIN');
  try {
    for (let i = 0; i < count; i++) statement.run(tenant.cid, tenant.contact, `B01${String(i).padStart(8, '0')}`);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

test('serialización incremental idéntica, incluidos caracteres especiales y vacío', () => {
  for (const rows of [[], [{ nullable: null, text: '"comillas"\nsalto, tildes áéíóú y emoji 😀', zero: 0 }, { text: 'otra fila' }]]) {
    assert.equal(serializeRows(rows.values()), JSON.stringify(rows));
  }
});

test('volumen: 60.000 facturas, heap por defecto, 607 idéntico byte a byte', async (t) => {
  const start = performance.now();
  const tenant = await register('volume');
  seedVolume(tenant, 60000);
  const url = '/reports/dgii-607?from=2000-01-01';
  process.env.REPORT_WORKER = 'on';
  const worker = await call(url, 'GET', undefined, tenant.token);
  assert.equal(worker.response.status, 200, worker.text.slice(0, 200));
  process.env.REPORT_WORKER = 'off';
  const inline = await call(url, 'GET', undefined, tenant.token);
  process.env.REPORT_WORKER = 'on';
  assert.equal(inline.response.status, 200);
  assert.equal(JSON.parse(worker.text).length, 60000);
  assert.equal(JSON.parse(inline.text).length, 60000);
  assert.ok(Buffer.from(worker.text).equals(Buffer.from(inline.text)));
  t.diagnostic(`Volumen 60.000: ${((performance.now() - start) / 1000).toFixed(3)} s`);
});

test('OOM real a 64 MB: API 500 genérico, log único y recuperación del worker', { timeout: 60000 }, async (t) => {
  const tenant = await register('oom');
  seedVolume(tenant, 300000);
  const child = fork(new URL('./fixtures/report-worker-api.js', import.meta.url), [], {
    env: { ...process.env, REPORT_WORKER: 'on', REPORT_WORKER_HEAP_MB: '64' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  t.after(async () => { if (child.exitCode !== null || child.signalCode !== null) return; const exited = once(child, 'exit'); child.kill(); await exited; });
  let log = '';
  child.stderr.on('data', (chunk) => { log += chunk; });
  await Promise.race([once(child, 'message'), once(child, 'exit').then(() => { throw new Error(log); })]);
  const request = async (token) => {
    const reply = once(child, 'message');
    child.send({ token });
    return (await reply)[0];
  };
  const response = await request(tenant.token);
  assert.equal(response.status, 500);
  assert.deepEqual(JSON.parse(response.text), { error: 'No se pudo generar el reporte.' });
  assert.equal(child.exitCode, null);
  const small = await request(tenantB.token);
  assert.equal(small.status, 200);
  assert.ok(JSON.parse(small.text).length > 0);
  const diagnostics = log.split('\n').filter((line) => line.includes('[report-worker]'));
  assert.equal(diagnostics.length, 1, log);
  assert.match(diagnostics[0], /report=dgii-607 cause=ERR_WORKER_OUT_OF_MEMORY/);
  assert.doesNotMatch(log, /HttpError|Worker oom|B0100000000/);
});
