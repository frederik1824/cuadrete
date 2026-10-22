import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { defaultsFingerprint, runDefaultBootstrap, DEFAULTS_FINGERPRINT_KEY } from '../src/startup-defaults.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE app_state(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE companies(id INTEGER PRIMARY KEY);
    CREATE TABLE role_profiles(company_id INTEGER,is_system INTEGER);
    CREATE TABLE accounts(company_id INTEGER);
    CREATE TABLE warehouses(company_id INTEGER,is_default INTEGER);
    INSERT INTO companies VALUES(1),(2);`);
  return db;
}

function valid(db, id) {
  db.prepare('INSERT INTO role_profiles VALUES(?,1)').run(id);
  db.prepare('INSERT INTO accounts VALUES(?)').run(id);
  db.prepare('INSERT INTO warehouses VALUES(?,1)').run(id);
}

test('huella igual omite recorrido y repara solo empresas incompletas', () => {
  const db = fixture();
  valid(db, 1); valid(db, 2);
  const ensureDefaults = (id) => valid(db, id);
  const ensureLedger = () => {};
  const fingerprint = defaultsFingerprint({ ensureDefaults, ensureLedger });
  db.prepare('INSERT INTO app_state(key,value) VALUES(?,?)').run(DEFAULTS_FINGERPRINT_KEY, fingerprint);
  let calls = 0;
  const run = (fp = fingerprint) => runDefaultBootstrap({ db, allCompanies: () => [1, 2], ensureDefaults: (id) => { calls++; ensureDefaults(id); }, ensureLedger, tx: (fn) => fn(), fingerprint: fp });
  assert.deepEqual(run(), { full: false, repaired: 0 });
  assert.equal(calls, 0);
  db.prepare('DELETE FROM accounts WHERE company_id=2').run();
  assert.deepEqual(run(), { full: false, repaired: 1 });
  assert.equal(calls, 1);
  assert.deepEqual(run('new-fingerprint'), { full: true, repaired: 0 });
  assert.equal(calls, 3);
  assert.equal(db.prepare('SELECT value FROM app_state WHERE key=?').get(DEFAULTS_FINGERPRINT_KEY).value, 'new-fingerprint');
  db.close();
});

test('fallo de siembra no persiste huella nueva', () => {
  const db = fixture();
  db.prepare('INSERT INTO app_state(key,value) VALUES(?,?)').run(DEFAULTS_FINGERPRINT_KEY, 'old');
  assert.throws(() => runDefaultBootstrap({ db, allCompanies: () => [1, 2], ensureDefaults: (id) => { if (id === 2) throw new Error('forzado'); }, ensureLedger() {}, tx: (fn) => fn(), fingerprint: 'new' }), /forzado/);
  assert.equal(db.prepare('SELECT value FROM app_state WHERE key=?').get(DEFAULTS_FINGERPRINT_KEY).value, 'old');
  db.close();
});

test('cambiar los datos semilla de cuentas cambia la huella y exige recorrido completo', () => {
  const db = fixture();
  const ensureDefaults = () => {};
  const ensureLedger = () => {};
  const seed = { ledger: { laterAccounts: [['21', '2107', 'ISC por pagar']] } };
  const fingerprint = defaultsFingerprint({ ensureDefaults, ensureLedger, seedData: seed });
  const altered = defaultsFingerprint({ ensureDefaults, ensureLedger, seedData: { ledger: { laterAccounts: [['21', '2107', 'ISC por pagar'], ['21', '2111', 'Nueva cuenta']] } } });
  assert.notEqual(altered, fingerprint);
  let visited = 0;
  const result = runDefaultBootstrap({ db, allCompanies: () => [1, 2], ensureDefaults: () => { visited++; }, ensureLedger, tx: (fn) => fn(), fingerprint: altered });
  assert.deepEqual(result, { full: true, repaired: 0 });
  assert.equal(visited, 2);
  db.close();
});
