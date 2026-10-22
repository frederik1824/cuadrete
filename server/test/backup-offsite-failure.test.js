import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devs-backup-offsite-failure-'));
process.env.DB_PATH = path.join(dir, 'source.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.BACKUP_RCLONE_REMOTE = 'test:<bucket>/<path>';
const { db } = await import('../src/db.js');
const { applyRetention, EXTERNAL_OK, EXTERNAL_PENDING, listBackups, runBackupCycle } = await import('../src/backup.js');
const { checkAlerts } = await import('../src/alerts.js');
const { runRclone } = await import('../src/backup-offsite.js');

const statfs = () => ({ bavail: 900000, bfree: 900000, blocks: 1000000, bsize: 1024, frsize: 1024 });

test('envío pendiente no acumula copias, reintenta, protege retención, alerta y respeta timeout', async (t) => {
  t.after(() => { delete process.env.BACKUP_RCLONE_REMOTE; });
  let now = new Date('2026-10-01T00:00:00.000Z');
  const failedShip = () => { throw new Error('destino no disponible'); };
  for (let hour = 0; hour < 24; hour += 1) {
    now = new Date(Date.parse('2026-10-01T00:00:00.000Z') + hour * 60 * 60 * 1000);
    await runBackupCycle({ now, ship: failedShip, statfs });
  }
  let files = fs.readdirSync(process.env.BACKUP_DIR).filter((name) => name.endsWith('.db'));
  assert.equal(files.length, 1);
  let rows = listBackups();
  assert.equal(rows.filter((row) => row.status === 'error').length, 0);
  assert.equal(rows.filter((row) => row.status === 'ok').length, 1);
  assert.ok(rows.find((row) => row.status === 'ok').detail.startsWith(EXTERNAL_PENDING));
  assert.ok((await checkAlerts({ now: Date.parse(now), backups: rows, send: async () => false })).problems.includes('backup-offsite'));

  now = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  await runBackupCycle({ now, ship: () => {}, statfs });
  rows = listBackups();
  assert.ok(rows.some((row) => row.detail === EXTERNAL_OK));
  assert.ok(!(await checkAlerts({ now: Date.parse(now), backups: rows, send: async () => false })).problems.includes('backup-offsite'));
  const clean = await checkAlerts({ now: Date.parse(now), backups: rows, send: async () => false });
  assert.ok(!clean.problems.includes('backup-offsite'));

  const seed = path.join(process.env.BACKUP_DIR, files[0]);
  for (const [file, created, detail] of [
    ['devs_erp-20201001-120000.db', '2020-10-01T12:00:00.000Z', EXTERNAL_PENDING],
    ['devs_erp-20251001-120000.db', '2025-10-01T12:00:00.000Z', EXTERNAL_PENDING],
  ]) {
    fs.copyFileSync(seed, path.join(process.env.BACKUP_DIR, file));
    db.prepare('INSERT INTO backup_log(file,size_bytes,kind,status,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(file, fs.statSync(path.join(process.env.BACKUP_DIR, file)).size, 'auto', 'ok', detail, created);
  }
  applyRetention({ now });
  assert.equal(fs.existsSync(path.join(process.env.BACKUP_DIR, 'devs_erp-20251001-120000.db')), true, 'retiene la pendiente más reciente fuera de ventana');
  assert.equal(fs.existsSync(path.join(process.env.BACKUP_DIR, 'devs_erp-20201001-120000.db')), false, 'elimina pendientes antiguas fuera de ventana');

  process.env.BACKUP_RCLONE_REMOTE = '';
  assert.ok(!(await checkAlerts({ now: Date.parse(now), backups: rows, send: async () => false })).problems.includes('backup-offsite'));
  const noRemoteCycleAt = new Date(now.getTime() + 26 * 60 * 60 * 1000);
  await runBackupCycle({ now: noRemoteCycleAt, ship: failedShip, statfs });
  const noRemote = listBackups().find((row) => row.created_at === noRemoteCycleAt.toISOString());
  assert.equal(noRemote.detail, null);
  process.env.BACKUP_RCLONE_REMOTE = 'test:<bucket>/<path>';

  await assert.rejects(runRclone([], (_command, _args, options) => {
    assert.equal(options.timeout, 900000);
    return { status: null, error: Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }) };
  }), /rclone superó el tiempo límite/);
});

test('Dockerfile instala rclone en runtime y statfs insuficiente impide crear archivo', async (t) => {
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const source = fs.readFileSync(path.resolve('..', 'Dockerfile'), 'utf8');
  assert.match(source, /FROM node:24-bookworm-slim AS runtime[\s\S]*?apt-get install -y --no-install-recommends rclone ca-certificates[\s\S]*?USER node/);
  const { createBackup } = await import('../src/backup.js');
  fs.mkdirSync(process.env.BACKUP_DIR, { recursive: true });
  const before = fs.readdirSync(process.env.BACKUP_DIR).filter((name) => name.endsWith('.db')).length;
  const result = await createBackup({ now: new Date('2027-01-01T00:00:00.000Z'), statfs: () => ({ bavail: 1, blocks: 1000, bsize: 1024 }) });
  assert.equal(result.status, 'error');
  assert.equal(result.detail, 'Espacio insuficiente para el respaldo');
  assert.equal(fs.readdirSync(process.env.BACKUP_DIR).filter((name) => name.endsWith('.db')).length, before);
});
