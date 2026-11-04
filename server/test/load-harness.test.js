import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { percentile, histogram, guardHost, guardDatabase } from '../../scripts/load/lib.mjs';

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
test('guardia de host local', () => {
  for (const host of ['https://cuadrate.example','http://10.0.0.5','http://127.0.0.1.evil.com']) assert.throws(() => guardHost(host));
  for (const host of ['http://127.0.0.1:4999','http://localhost:4999','http://[::1]:4999']) assert.equal(guardHost(host), host);
  const result = spawnSync(process.execPath, ['scripts/load/run-load.mjs','--base','https://cuadrate.example'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 2);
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
  assert.equal(JSON.parse(verified.stdout).ok, true);
});
