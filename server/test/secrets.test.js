import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { runMigrations } from '../src/migrations.js';
import { encryptSecret, decryptSecret, isEncryptedSecret, migrateSecrets, assertProductionConfiguration } from '../src/secrets.js';

process.env.SECRETS_ENCRYPTION_KEY = 'test-key-alpha-0123456789'; // valor de prueba
process.env.SECRETS_ENCRYPTION_KEY_VERSION = 'v1';
process.env.ALLOW_DEMO_REGISTER = '1';
const apiDir = mkdtempSync(path.join(tmpdir(), 'devs-secrets-api-'));
process.env.DB_PATH = path.join(apiDir, 'api.db');
const { app } = await import('../src/index.js');
const { run, get, all } = await import('../src/db.js');

function request(method, url, token, body, extraHeaders = {}) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method, url: `/api${url}`,
      headers: { ...extraHeaders, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      getHeader(name) { return this.headers[name]; },
      removeHeader(name) { delete this.headers[name]; },
      writeHead(status) { this.statusCode = status; },
      write() {},
      end(chunk) { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); },
    });
    app.handle(req, res);
  });
}

test('cifra y descifra secretos con AES-GCM; una clave equivocada falla sin exponer el texto', () => {
  const value = 'CERTIFICADO-DE-PRUEBA-P12';
  const encrypted = encryptSecret(value);
  assert.ok(isEncryptedSecret(encrypted));
  assert.notEqual(encrypted, value);
  assert.equal(decryptSecret(encrypted), value);
  process.env.SECRETS_ENCRYPTION_KEY = 'wrong-key-987654321';
  assert.throws(() => decryptSecret(encrypted), (error) => !error.message.includes(value));
  process.env.SECRETS_ENCRYPTION_KEY = 'test-key-alpha-0123456789';
});

test('la migración cifra P12 y contraseña SMTP de ejemplo, es idempotente y permite rotar clave', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE companies (id INTEGER PRIMARY KEY, ecf_settings TEXT, mail_settings TEXT)');
  const p12 = 'P12-DE-PRUEBA-EJEMPLO';
  const certificatePassword = 'CLAVE-CERTIFICADO-EJEMPLO';
  const smtpPassword = 'SMTP-PASSWORD-EJEMPLO';
  db.prepare('INSERT INTO companies VALUES(1, ?, ?)').run(
    JSON.stringify({ cert_p12: p12, cert_password: certificatePassword }),
    JSON.stringify({ host: 'smtp.example.test', pass: smtpPassword }),
  );
  migrateSecrets(db);
  const first = db.prepare('SELECT * FROM companies WHERE id=1').get();
  assert.ok(!first.ecf_settings.includes(p12) && !first.mail_settings.includes(smtpPassword));
  assert.equal(decryptSecret(JSON.parse(first.ecf_settings).cert_p12), p12);
  assert.equal(decryptSecret(JSON.parse(first.ecf_settings).cert_password), certificatePassword);
  assert.equal(decryptSecret(JSON.parse(first.mail_settings).pass), smtpPassword);
  migrateSecrets(db);
  assert.deepEqual(db.prepare('SELECT * FROM companies WHERE id=1').get(), first);

  process.env.SECRETS_ENCRYPTION_KEY_V1 = process.env.SECRETS_ENCRYPTION_KEY;
  process.env.SECRETS_ENCRYPTION_KEY = 'test-key-beta-987654321';
  process.env.SECRETS_ENCRYPTION_KEY_VERSION = 'v2';
  migrateSecrets(db);
  const rotated = db.prepare('SELECT * FROM companies WHERE id=1').get();
  assert.match(JSON.parse(rotated.ecf_settings).cert_p12, /^enc:v2:/);
  assert.equal(decryptSecret(JSON.parse(rotated.mail_settings).pass), smtpPassword);
  delete process.env.SECRETS_ENCRYPTION_KEY_V1;
  process.env.SECRETS_ENCRYPTION_KEY = 'test-key-alpha-0123456789';
  process.env.SECRETS_ENCRYPTION_KEY_VERSION = 'v1';
  db.close();
});

test('migrateSecrets omite el recorrido con versión de clave guardada', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE companies(id INTEGER PRIMARY KEY,ecf_settings TEXT,mail_settings TEXT);
    CREATE TABLE app_state(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO companies VALUES(1,'{"cert_p12":','');
    INSERT INTO app_state(key,value) VALUES('secrets_key_version','v1');`);
  assert.deepEqual(migrateSecrets(db), { migrated: false, companies: 0 });
  db.prepare("UPDATE app_state SET value='v2' WHERE key='secrets_key_version'").run();
  assert.throws(() => migrateSecrets(db), /JSON/);
  db.close();
});

test('el primer arranque posterior a migraciones guarda versión y el siguiente omite secretos', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'devs-secrets-state-'));
  const db = new DatabaseSync(path.join(dir, 'state.db'));
  db.exec(`CREATE TABLE companies(id INTEGER PRIMARY KEY,ecf_settings TEXT,mail_settings TEXT);
    PRAGMA user_version=3;`);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  runMigrations({ db, backupDir: path.join(dir, 'backups') });
  assert.deepEqual(migrateSecrets(db), { migrated: true, companies: 0 });
  assert.equal(db.prepare("SELECT value FROM app_state WHERE key='secrets_key_version'").get().value, process.env.SECRETS_ENCRYPTION_KEY_VERSION);
  db.prepare('INSERT INTO companies(id,ecf_settings,mail_settings) VALUES(1,?,?)').run('{"cert_p12":', '');
  assert.deepEqual(migrateSecrets(db), { migrated: false, companies: 0 });
});

const OFFSITE = { BACKUP_RCLONE_REMOTE: 'remoto:cuadrate', BACKUP_ENCRYPTION_KEY: 'a'.repeat(64) };

test('producción informa todas las variables críticas ausentes en español', () => {
  assert.throws(() => assertProductionConfiguration({ NODE_ENV: 'production' }), (error) => {
    return ['APP_URL', 'MFA_ENCRYPTION_KEY', 'SECRETS_ENCRYPTION_KEY', 'PLATFORM_ADMIN_EMAILS', 'TRUST_PROXY', 'REQUIRE_EMAIL_VERIFICATION', 'BACKUP_RCLONE_REMOTE', 'BACKUP_ENCRYPTION_KEY'].every((name) => error.message.includes(name));
  });
  assert.doesNotThrow(() => assertProductionConfiguration({ NODE_ENV: 'test' }));
  assert.doesNotThrow(() => assertProductionConfiguration({ NODE_ENV: 'production', APP_URL: 'https://erp.example.test', MFA_ENCRYPTION_KEY: 'mfa-key', SECRETS_ENCRYPTION_KEY: 'secret-key', PLATFORM_ADMIN_EMAILS: 'admin@example.test', TRUST_PROXY: 'loopback', REQUIRE_EMAIL_VERIFICATION: '1', ...OFFSITE }));
  assert.throws(() => assertProductionConfiguration({ NODE_ENV: 'production', APP_URL: 'https://erp.example.test', MFA_ENCRYPTION_KEY: 'mfa-key', SECRETS_ENCRYPTION_KEY: 'secret-key', PLATFORM_ADMIN_EMAILS: 'admin@example.test', TRUST_PROXY: 'loopback', REQUIRE_EMAIL_VERIFICATION: '0', ...OFFSITE }), /REQUIRE_EMAIL_VERIFICATION debe ser 1/);
  const base = { NODE_ENV: 'production', APP_URL: 'https://erp.example.test', MFA_ENCRYPTION_KEY: 'mfa-key', SECRETS_ENCRYPTION_KEY: 'secret-key', PLATFORM_ADMIN_EMAILS: 'admin@example.test', TRUST_PROXY: 'loopback', REQUIRE_EMAIL_VERIFICATION: '1' };
  assert.throws(() => assertProductionConfiguration({ ...base, ...OFFSITE, BACKUP_ENCRYPTION_KEY: 'corta' }), /BACKUP_ENCRYPTION_KEY debe contener 32 bytes/);
  assert.throws(() => assertProductionConfiguration({ ...base, BACKUP_ENCRYPTION_KEY: OFFSITE.BACKUP_ENCRYPTION_KEY }), /BACKUP_RCLONE_REMOTE/);
});

test('el arranque real en producción falla con una lista clara de variables', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'devs-startup-'));
  try {
    const result = spawnSync(process.execPath, ['-e', "import('./src/index.js')"], {
      cwd: new URL('..', import.meta.url),
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production', DB_PATH: path.join(dir, 'test.db'), APP_URL: '', MFA_ENCRYPTION_KEY: '', SECRETS_ENCRYPTION_KEY: '', PLATFORM_ADMIN_EMAILS: '', TRUST_PROXY: '', REQUIRE_EMAIL_VERIFICATION: '' },
    });
    assert.notEqual(result.status, 0);
    for (const name of ['APP_URL', 'MFA_ENCRYPTION_KEY', 'SECRETS_ENCRYPTION_KEY', 'PLATFORM_ADMIN_EMAILS', 'TRUST_PROXY', 'REQUIRE_EMAIL_VERIFICATION', 'BACKUP_RCLONE_REMOTE', 'BACKUP_ENCRYPTION_KEY']) assert.ok(result.stderr.includes(name));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('rutas e-CF/correo y exportación nunca revelan certificados ni contraseñas', async () => {
  const registration = await request('POST', '/auth/register', '', {
    name: 'Admin secreto', email: 'secret-api@test.local', password: 'Password-test-99',
    company_name: 'Empresa secretos', accept_terms: true, demo: true,
  });
  assert.equal(registration.status, 201);
  const { token, user } = registration.data;
  const p12 = 'CERT-P12-VALOR-SECRETO-PRUEBA';
  const certPassword = 'CERT-PASSWORD-VALOR-PRUEBA';
  const smtpPassword = 'SMTP-PASSWORD-VALOR-PRUEBA';
  run('UPDATE companies SET ecf_settings=? WHERE id=?', JSON.stringify({ cert_p12: p12, cert_password: certPassword }), user.company_id);
  run('UPDATE companies SET mail_settings=? WHERE id=?', JSON.stringify({ host: 'smtp.example.test', from_email: 'a@example.test', pass: smtpPassword }), user.company_id);
  migrateSecrets((await import('../src/db.js')).db);

  const apiBodies = [
    (await request('GET', '/ecf/settings', token)).data,
    (await request('GET', '/mail-settings', token)).data,
    (await request('GET', '/auth/me', token)).data,
    (await request('PUT', '/ecf/settings', token, { enabled: true })).data,
    (await request('PUT', '/mail-settings', token, { pass: smtpPassword })).data,
  ];
  const exported = await request('GET', '/account/export', token, undefined, { 'x-account-password': 'Password-test-99' });
  apiBodies.push(exported.data);
  for (const body of apiBodies) {
    const json = JSON.stringify(body);
    for (const secret of [p12, certPassword, smtpPassword]) assert.ok(!json.includes(secret));
  }
  const storage = get('SELECT ecf_settings, mail_settings FROM companies WHERE id=?', user.company_id);
  const settingsAudit = all("SELECT before_json,after_json FROM audit_log WHERE company_id=? AND entity='mail_settings'", user.company_id);
  assert.ok(settingsAudit.length > 0);
  assert.doesNotMatch(JSON.stringify(settingsAudit), /SMTP-PASSWORD-VALOR-PRUEBA/);
  assert.ok(!storage.ecf_settings.includes(p12));
  assert.ok(!storage.mail_settings.includes(smtpPassword));
  assert.equal(JSON.parse(exported.data.data.companies[0].ecf_settings).has_certificate, true);
  rmSync(apiDir, { recursive: true, force: true });
});
