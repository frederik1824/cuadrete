import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function statRecord(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return { size: stat.size, mtimeMs: stat.mtimeMs };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function protectedDataSnapshot() {
  const backupPath = path.join(serverDir, 'backups');
  let backups = null;
  try {
    backups = fs.readdirSync(backupPath).sort().map((name) => ({ name, ...statRecord(path.join(backupPath, name)) }));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { backups, database: statRecord(path.join(serverDir, 'devs_erp.db')) };
}

test('la suite sin DB_PATH ni BACKUP_DIR no modifica datos locales reales', (t) => {
  const before = protectedDataSnapshot();
  const env = { ...process.env };
  delete env.DB_PATH;
  delete env.BACKUP_DIR;
  const child = spawnSync(process.execPath, [
    '--import', './test/setup-env.js', '--test',
    'test/password.test.js', 'test/provision-platform-admin.test.js',
  ], { cwd: serverDir, env, encoding: 'utf8', timeout: 120_000 });
  const after = protectedDataSnapshot();
  assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
  assert.deepEqual(after, before, 'server/backups o server/devs_erp.db cambió durante la suite representativa');
  t.diagnostic(`Suite representativa ejecutada desde ${os.tmpdir()} con DB_PATH y BACKUP_DIR ausentes.`);
});
