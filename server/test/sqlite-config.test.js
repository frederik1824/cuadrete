import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { runWalMaintenance } from '../src/wal-maintenance.js';

const root = path.basename(process.cwd()) === 'server' ? process.cwd() : path.resolve('server');
const dir = mkdtempSync(path.join(tmpdir(), 'pm-d8-'));
process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
const childCode = `import {db} from './src/db.js'; console.log(JSON.stringify(Object.fromEntries(['busy_timeout','wal_autocheckpoint','journal_size_limit','cache_size','synchronous','journal_mode'].map(k=>[k,Object.values(db.prepare('PRAGMA '+k).get())[0]])))); db.close();`;
function pragmas(env = {}) {
  const controlledEnv = { ...process.env };
  for (const key of ['DB_BUSY_TIMEOUT_MS', 'DB_WAL_AUTOCHECKPOINT_PAGES', 'DB_JOURNAL_SIZE_LIMIT_MB', 'DB_CACHE_MB', 'DB_SYNCHRONOUS']) delete controlledEnv[key];
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', childCode], { cwd: root, encoding: 'utf8', env: { ...controlledEnv, DB_PATH: path.join(dir, `db-${Math.random()}.sqlite`), ...env } });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim().split('\n').at(-1));
}
function runChild(code, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}
test('PM-D8 defaults, valid overrides, invalid values, synchronous FULL', () => {
  assert.deepEqual(pragmas(), { busy_timeout: 5000, wal_autocheckpoint: 1000, journal_size_limit: 64 * 1024 * 1024, cache_size: -20000, synchronous: 2, journal_mode: 'wal' });
  assert.deepEqual(pragmas({ DB_BUSY_TIMEOUT_MS: '321', DB_WAL_AUTOCHECKPOINT_PAGES: '2500', DB_JOURNAL_SIZE_LIMIT_MB: '12', DB_CACHE_MB: '32', DB_SYNCHRONOUS: '0' }), { busy_timeout: 321, wal_autocheckpoint: 2500, journal_size_limit: 12 * 1024 * 1024, cache_size: -32000, synchronous: 2, journal_mode: 'wal' });
  for (const [key, values, fallbackKey] of [
    ['DB_BUSY_TIMEOUT_MS', ['x', '-1', '60001', ''], 'busy_timeout'],
    ['DB_WAL_AUTOCHECKPOINT_PAGES', ['x', '-1', '0', '99', '100001', ''], 'wal_autocheckpoint'],
    ['DB_JOURNAL_SIZE_LIMIT_MB', ['x', '-1', '0', '4097', ''], 'journal_size_limit'],
    ['DB_CACHE_MB', ['x', '-1', '0', '7', '513', ''], 'cache_size'],
  ]) for (const value of values) {
    const p = pragmas({ [key]: value });
    const fallback = { busy_timeout: 5000, wal_autocheckpoint: 1000, journal_size_limit: 64 * 1024 * 1024, cache_size: -20000 }[fallbackKey];
    assert.equal(p[fallbackKey], fallback, `${key}=${JSON.stringify(value)}`);
    assert.equal(p.synchronous, 2);
  }
});

test('busy_timeout predeterminado espera al escritor externo y cero falla rápido', async () => {
  for (const timeout of [undefined, '0']) {
    const file = path.join(dir, `busy-${timeout ?? 'default'}.sqlite`);
    const env = { ...process.env, DB_PATH: file };
    const init = await runChild(`import {db} from './src/db.js'; db.close();`, env);
    assert.equal(init.status, 0, init.stderr);
    const holder = spawn(process.execPath, ['--input-type=module', '-e', `import {db} from './src/db.js'; db.exec('BEGIN IMMEDIATE'); console.log('LOCKED'); setTimeout(()=>{db.exec('ROLLBACK');db.close()},600);`], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const holderClosed = new Promise((resolve) => holder.once('close', resolve));
    await new Promise((resolve, reject) => {
      let out = '';
      holder.stdout.on('data', (chunk) => { out += chunk; if (out.includes('LOCKED')) resolve(); });
      holder.once('error', reject);
      holder.once('close', (status) => { if (!out.includes('LOCKED')) reject(new Error(`lock holder terminó ${status}`)); });
    });
    const started = performance.now();
    const writerEnv = { ...env, ...(timeout === undefined ? {} : { DB_BUSY_TIMEOUT_MS: timeout }) };
    const writer = await runChild(`import {DatabaseSync} from 'node:sqlite'; const db=new DatabaseSync(process.env.DB_PATH); db.exec('PRAGMA busy_timeout = '+(process.env.DB_BUSY_TIMEOUT_MS ?? 5000)); try { db.prepare("INSERT INTO backup_log(kind,status) VALUES('manual','ok')").run(); console.log('WROTE'); } catch(e) { console.log(e.errcode === 5 ? 'SQLITE_BUSY' : e.errstr || e.code); process.exitCode=2; } finally { db.close(); }`, writerEnv);
    const elapsed = performance.now() - started;
    await holderClosed;
    if (timeout === undefined) {
      assert.equal(writer.status, 0, writer.stderr);
      assert.match(writer.stdout, /WROTE/);
      assert.ok(elapsed >= 450 && elapsed < 5000, `espera observada ${elapsed.toFixed(1)}ms`);
    } else {
      assert.equal(writer.status, 2);
      assert.match(writer.stdout, /SQLITE_BUSY/);
      assert.ok(elapsed < 500, `busy_timeout=0 tardó ${elapsed.toFixed(1)}ms`);
    }
  }
});

test('mantenimiento WAL trunca cuando excede umbral, omite WAL pequeño y maneja busy', () => {
  const file = path.join(dir, 'wal.sqlite');
  const database = new DatabaseSync(file);
  database.exec('PRAGMA journal_mode=WAL; CREATE TABLE entries (value TEXT);');
  const add = database.prepare('INSERT INTO entries VALUES (?)');
  for (let i = 0; i < 12000; i++) add.run('x'.repeat(800));
  const walPath = `${file}-wal`;
  const walBytes = statSync(walPath).size;
  assert.equal(runWalMaintenance({ db: database, walBytes, thresholdBytes: 1, log() {} }).ok, true);
  assert.ok(statSync(walPath).size <= 1);
  assert.equal(runWalMaintenance({ db: database, walBytes: 0, thresholdBytes: 1, log() {} }), null);
  let logged = false, calls = 0;
  const fakeDb = { prepare() { return { get() { calls++; return calls === 1 ? { busy: 1, checkpointed: 0 } : { busy: 0, checkpointed: 5 }; } }; } };
  const result = runWalMaintenance({ db: fakeDb, walBytes: 20, thresholdBytes: 1, log() { logged = true; } });
  assert.equal(result.ok, false);
  assert.equal(logged, true);
  assert.equal(runWalMaintenance({ db: fakeDb, walBytes: 20, thresholdBytes: 1, log() {} }).ok, true);
  assert.equal(calls, 2);
  database.close();
});
