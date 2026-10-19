import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devs-staging-'));
process.env.APP_ENV = 'staging';
process.env.STAGING_MAIL_ALLOWLIST = 'qa@example.test';
const { sendPlatformMail, setPlatformMailTransportForTests } = await import('../src/mailer.js');

test('staging bloquea destinatario de correo fuera de lista blanca', async (t) => {
  t.after(() => { setPlatformMailTransportForTests(null); delete process.env.APP_ENV; delete process.env.STAGING_MAIL_ALLOWLIST; });
  const sent = [];
  setPlatformMailTransportForTests(async (_settings, message) => sent.push(message.to));
  await sendPlatformMail({ to: 'cliente@example.com', subject: 'No debe salir', text: 'Prueba' });
  await sendPlatformMail({ to: 'qa@example.test', subject: 'Permitido', text: 'Prueba' });
  assert.deepEqual(sent, ['qa@example.test']);
});

test('copia de staging sustituye correos, nombres, RNC, teléfonos y direcciones', (t) => {
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, 'source.db');
  const targetPath = path.join(dir, 'staging.db');
  const db = new DatabaseSync(sourcePath);
  db.exec(`CREATE TABLE users(name TEXT, email TEXT); CREATE TABLE companies(name TEXT, trade_name TEXT, rnc TEXT, address TEXT, phone TEXT, email TEXT); CREATE TABLE contacts(name TEXT, identification TEXT, email TEXT, phone TEXT, mobile TEXT, address TEXT);
    INSERT INTO users VALUES ('Nombre Original','original@example.com');
    INSERT INTO companies VALUES ('Empresa Original','Comercial Original','101234567','Av. Original 123','8095551234','admin@original.com');
    INSERT INTO contacts VALUES ('Contacto Original','00112345678','contacto@original.com','8295551234','8495551234','Calle Privada 1');`);
  db.close();
  const root = path.resolve('..');
  const run = spawnSync(process.execPath, ['scripts/make-staging-copy.mjs', sourcePath, targetPath], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const result = new DatabaseSync(targetPath, { readOnly: true });
  const dump = JSON.stringify({ users: result.prepare('SELECT * FROM users').all(), companies: result.prepare('SELECT * FROM companies').all(), contacts: result.prepare('SELECT * FROM contacts').all() });
  result.close();
  for (const original of ['original@example.com', 'admin@original.com', 'contacto@original.com', '101234567', '00112345678', 'Nombre Original', 'Empresa Original', 'Contacto Original', '8095551234', 'Av. Original 123', 'Calle Privada 1']) assert.equal(dump.includes(original), false, original);
});
