import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, statSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { percentile, histogram, guardHost, guardDatabase, guardEnvironment, classifyRace, serverLockCounter, summary } from '../../scripts/load/lib.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
test('percentiles nearest-rank e histograma', () => {
  assert.equal(percentile([], 95), null);
  assert.equal(percentile([42], 99), 42);
  const values = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.equal(percentile(values, 50), 50);
  assert.equal(percentile(values, 95), 95);
  assert.equal(percentile(values, 99), 99);
  assert.equal(percentile(values, 100), 100);
  assert.equal(values[0], 100);
  assert.deepEqual(histogram([1,10,11,100], [10,50]).map(b => b.count), [2,1,1]);
});
test('guardia de host local', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'load-host-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tokens = path.join(dir, 'tokens.json');
  writeFileSync(tokens, JSON.stringify([{ companyId: 1, token: 'synthetic', clientIds: [1], itemIds: [1], openInvoiceIds: [1], accountIds: { bank: 1, sales: 2, receivable: 3 } }]));
  for (const host of ['https://cuadrate.example','http://10.0.0.5','http://127.0.0.1.evil.com']) assert.throws(() => guardHost(host));
  for (const host of ['http://127.0.0.1:4999','http://localhost:4999','http://[::1]:4999']) assert.equal(guardHost(host), host);
  const result = spawnSync(process.execPath, ['scripts/load/run-load.mjs','--base','https://cuadrate.example','--tokens',tokens,'--out',path.join(dir, 'out')], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Solo se admite un origen HTTP local/);
  assert.equal(existsSync(path.join(dir, 'out')), false);
});
for (const [name, env, exists] of [
  ['NODE_ENV=production', { NODE_ENV: 'production' }, () => false],
  ['DB_PATH=/data/x.db', { DB_PATH: '/data/x.db' }, () => false],
  ['/data/cuadrate.db existente', {}, filename => filename === '/data/cuadrate.db'],
  ['/data/devs_erp.db existente', {}, filename => filename === '/data/devs_erp.db'],
]) test(`guardEnvironment rechaza ${name}`, () => {
  assert.throws(() => guardEnvironment(env, { exists }), /producción/);
});
test('guardEnvironment acepta un entorno limpio', () => {
  assert.doesNotThrow(() => guardEnvironment({}, { exists: () => false }));
});
for (const script of ['seed-load-db.mjs', 'run-load.mjs']) test(`${script}: guardia antes de argumentos y acciones`, () => {
  const result = spawnSync(process.execPath, [`scripts/load/${script}`, '--invalid'], { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /producción/);
});
for (const [outcome, statuses, after] of [
  ['one', [201, 400], { status: 500 }],
  ['double', [201, 201], { status: 200, data: { paid: 200, total: 100 } }],
  ['none-already-paid', [400, 400], { status: 200, data: { paid: 99.995, total: 100 } }],
  ['none-unexpected', [400, 500], { status: 200, data: { paid: 0, total: 100 } }],
]) test(`classifyRace: ${outcome}`, () => {
  assert.equal(classifyRace(statuses.map(status => ({ status })), after), outcome);
});
test('classifyRace: GET fallido o sin importes no prueba pago previo', () => {
  const pair = [{ status: 400 }, { status: 400 }];
  for (const after of [{ status: 500, data: { paid: 100, total: 100 } }, { status: 200, data: {} }]) assert.equal(classifyRace(pair, after), 'none-unexpected');
});
test('serverLocked cuenta solo líneas nuevas por escalón', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'load-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'server.log');
  writeFileSync(log, 'SQLITE_BUSY anterior\n');
  const count = serverLockCounter(log);
  appendFileSync(log, 'normal\nsqlite_busy: database is locked\ndatabase is locked\nSQLITE_');
  assert.equal(count(), 2);
  appendFileSync(log, 'BUSY parcial\nnormal\n');
  assert.equal(count(), 1);
  assert.equal(count(), 0);
});
test('RESUMEN destaca double y none-unexpected y muestra serverLocked', () => {
  const empty = { requests: 0, rps: 0, codes: {}, serverErrors: 0, locked: 0 };
  const report = summary([{ scenario: 'payments', steps: [{ concurrency: 1, routes: {}, health: empty, innocent: empty, serverLocked: 3, raceOutcomes: { one: 1, double: 2, 'none-already-paid': 3, 'none-unexpected': 4 } }] }]);
  assert.match(report, /serverLocked/);
  assert.match(report, /\*\*ALERTA: payments, 1 usuarios: double=2; none-unexpected=4\.\*\*/);
});
test('guardia de base nueva y rutas protegidas', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'load-guards-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const filename of ['devs_erp.db','cuadrate.db','/data/x.db','/data/../data/x.db','x.sqlite']) assert.throws(() => guardDatabase(filename));
  assert.throws(() => guardDatabase('/tmp/new.db', { physicalPath: '/data/new.db' }));
  const existing = path.join(dir, 'exists.db');
  writeFileSync(existing, 'no tocar');
  assert.throws(() => guardDatabase(existing, { exists: existsSync(existing) }));
  assert.equal(guardDatabase(path.join(dir,'new.db')), path.join(dir,'new.db'));
  const result = spawnSync(process.execPath, ['scripts/load/seed-load-db.mjs','--db',existing,'--companies','2','--out',path.join(dir,'tokens.json')], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.equal(statSync(existing).size, 8);
});
test('humo en proceso: app.handle siembra dos empresas y verificador limpio', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'load-smoke-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = path.join(dir, 'smoke.db'), out = path.join(dir, 'tokens.json');
  const { seed } = await import('../../scripts/load/seed-load-db.mjs');
  const result = await seed({ db, out, companies: 2, clients: 2, items: 2, invoices: 3 });
  assert.equal(result.companies, 2);
  assert.equal(statSync(out).mode & 0o777, 0o600);
  const verified = spawnSync(process.execPath, ['scripts/load/verify-after-load.mjs','--db',db,'--writes',out], { cwd: root, encoding: 'utf8', timeout: 30000 });
  assert.equal(verified.status, 0, verified.stdout + verified.stderr);
  const clean = JSON.parse(verified.stdout);
  assert.equal(clean.ok, true);
  const baseline = path.join(dir, 'baseline.json');
  clean.reconciliation.checks.find(c => c.id === 'sales_total_vs_lines').count = 5;
  writeFileSync(baseline, JSON.stringify(clean));
  const database = new DatabaseSync(db);
  try {
    database.exec("UPDATE sales_docs SET total=total+1 WHERE doc_type='invoice'");
    for (const [count, status] of [[6, 1], [4, 0]]) await t.test(`baseline: sales_total_vs_lines de 5 a ${count} sale ${status}`, () => {
      if (count === 4) database.exec("UPDATE sales_docs SET total=total-1 WHERE id IN (SELECT id FROM sales_docs WHERE doc_type='invoice' ORDER BY id LIMIT 2)");
      const checked = spawnSync(process.execPath, ['scripts/load/verify-after-load.mjs', '--db', db, '--writes', out, '--baseline', baseline], { cwd: root, encoding: 'utf8', timeout: 30000 });
      assert.equal(checked.status, status, checked.stdout + checked.stderr);
      const report = JSON.parse(checked.stdout);
      assert.equal(report.ok, status === 0);
      assert.deepEqual(report.baselineDelta.find(c => c.id === 'sales_total_vs_lines'), { id: 'sales_total_vs_lines', before: 5, after: count });
      for (const id of ['duplicateNumbers', 'overpaid', 'unbalanced', 'negativeStock']) assert.deepEqual(report.baselineDelta.find(c => c.id === id), { id, before: 0, after: 0 });
    });
  } finally { database.close(); }
});
