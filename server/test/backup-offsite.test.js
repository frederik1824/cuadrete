import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { encryptBackup, decryptBackup, runRclone, shipBackup } from '../src/backup-offsite.js';
import { spawnSync } from 'node:child_process';

const key = Buffer.alloc(32, 7);

test('AES-GCM cifra, descifra y detecta respaldo alterado', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devs-encrypted-backup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const original = path.join(dir, 'source.db');
  const db = new DatabaseSync(original);
  db.exec('CREATE TABLE sample(value TEXT); INSERT INTO sample VALUES (\'restaurable\')');
  db.close();
  const encrypted = path.join(dir, 'source.db.enc');
  const restored = path.join(dir, 'restored.db');
  encryptBackup(original, encrypted, key);
  decryptBackup(encrypted, restored, key);
  const check = new DatabaseSync(restored, { readOnly: true });
  assert.equal(check.prepare('SELECT value FROM sample').get().value, 'restaurable');
  check.close();
  const bytes = fs.readFileSync(encrypted);
  bytes[bytes.length - 1] ^= 1;
  fs.writeFileSync(encrypted, bytes);
  assert.throws(() => decryptBackup(encrypted, path.join(dir, 'bad.db'), key), /corrupto|clave/);
});

test('rclone usa ejecutor inyectable y explica cuando falta', () => {
  let invocation;
  const output = runRclone(['listremotes'], (command, args) => {
    invocation = { command, args };
    return { status: 0, stdout: 'test:\n' };
  });
  assert.equal(output, 'test:\n');
  assert.deepEqual(invocation, { command: 'rclone', args: ['listremotes'] });
  assert.throws(() => runRclone([], () => ({ error: { code: 'ENOENT' } })), /rclone no está instalado/);
});

test('envía un archivo cifrado y verifica el tamaño remoto sin red real', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devs-rclone-ship-'));
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); delete process.env.BACKUP_ENCRYPTION_KEY; delete process.env.BACKUP_REMOTE_RETENTION_DAYS; });
  const source = path.join(dir, 'backup.db');
  fs.writeFileSync(source, 'base sqlite de prueba');
  process.env.BACKUP_ENCRYPTION_KEY = key.toString('hex');
  process.env.BACKUP_REMOTE_RETENTION_DAYS = '30';
  const calls = [];
  const result = shipBackup(source, {
    remote: 'test:erp/backups',
    executor(_command, args) {
      calls.push(args);
      if (args[0] === 'lsjson') return { status: 0, stdout: JSON.stringify([{ Name: 'backup.db.enc', Size: fs.statSync(`${source}.enc`).size }]) };
      return { status: 0, stdout: '' };
    },
  });
  assert.equal(result.shipped, true);
  assert.deepEqual(calls.map((args) => args[0]), ['copyto', 'lsjson', 'delete']);
  assert.equal(fs.existsSync(`${source}.enc`), false);
});

test('ensayo de restauración compara conteos y deja informe fechado', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devs-restore-drill-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'source.db');
  const source = new DatabaseSync(dbPath);
  source.exec('CREATE TABLE things(id INTEGER); INSERT INTO things VALUES (1),(2),(3)');
  source.close();
  const backupDir = path.join(dir, 'backups');
  fs.mkdirSync(backupDir);
  fs.copyFileSync(dbPath, path.join(backupDir, 'devs_erp-20261015-120000.db'));
  const reports = path.join(dir, 'reports');
  const run = spawnSync(process.execPath, ['scripts/restore-drill.mjs'], {
    cwd: path.resolve('..'),
    env: { ...process.env, DB_PATH: dbPath, BACKUP_DIR: backupDir, RESTORE_DRILL_REPORT_DIR: reports },
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  const reportPath = path.join(reports, fs.readdirSync(reports)[0]);
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  assert.equal(report.counts_match, true);
  assert.equal(report.table_counts.things, 3);
});
