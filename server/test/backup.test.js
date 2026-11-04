import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { LATEST_SCHEMA_VERSION } from '../src/migrations.js';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-backup-'));
process.env.DB_PATH = path.join(dir, 'source.db');
process.env.ALLOW_DEMO_REGISTER = '1';
process.env.BACKUP_DIR = path.join(dir, 'backups');
const { app } = await import('../src/index.js');
const { db, get, insert, run } = await import('../src/db.js');
const { auditLog } = await import('../src/audit-log.js');
const { hashToken } = await import('../src/lib.js');
const { applyRetention, createBackup, listBackups, BACKUP_DIR } = await import('../src/backup.js');

async function request(url, method = 'GET', body, token) {
  return new Promise((resolve, reject) => {
    const bytes = body == null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body));
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1',
    });
    const response = Object.create(app.response);
    Object.assign(response, {
      statusCode: 200,
      headers: {},
      setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
      getHeader(key) { return this.headers[key.toLowerCase()]; },
      removeHeader(key) { delete this.headers[key.toLowerCase()]; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
      write() {},
      end(chunk) {
        try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); }
        catch { resolve({ status: this.statusCode, data: String(chunk || '') }); }
      },
    });
    app.handle(req, response, (error) => error && reject(error));
  });
}

test('crea respaldos íntegros, aplica retención y protege la API', async (t) => {
  t.after(() => {
    delete process.env.PLATFORM_ADMIN_EMAILS;
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const registered = await request('/auth/register', 'POST', {
    name: 'Admin Backup', email: 'backup@test.local', password: 'Strong-secret-123', company_name: 'Empresa Backup', accept_terms: true, demo: true,
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const adminToken = registered.data.token;
  // La API de respaldos es solo del superadministrador con 2FA verificada: este usuario lo es en la prueba.
  process.env.PLATFORM_ADMIN_EMAILS = 'backup@test.local';
  run('UPDATE sessions SET mfa_verified_at=? WHERE user_id=?', new Date().toISOString(), registered.data.user.id);
  const companyId = registered.data.user.company_id;
  const { tx } = await import('../src/db.js');
  tx(() => auditLog(companyId, { action: 'backup-test', entity: 'test', after: { total: 987654 } }));
  const sourceCompanyCount = get('SELECT COUNT(*) AS count FROM companies').count;
  const sourceSalesCount = get('SELECT COUNT(*) AS count FROM sales_docs').count;
  const first = await createBackup({ kind: 'manual', now: new Date('2026-10-01T12:00:00.000Z') });
  assert.equal(first.status, 'ok');
  assert.ok(readdirSync(BACKUP_DIR).includes(first.file));
  const anchorPath = path.join(BACKUP_DIR, `${first.file}.audit-anchor.json`);
  const anchor = JSON.parse(await import('node:fs').then(({ readFileSync }) => readFileSync(anchorPath, 'utf8')));
  assert.equal(anchor.created_at, '2026-10-01T12:00:00.000Z');
  assert.equal(anchor.schema_version, LATEST_SCHEMA_VERSION);
  assert.equal(typeof anchor.chains[String(companyId)], 'string');
  assert.doesNotMatch(JSON.stringify(anchor), /987654|business|password/);
  const backedUp = new DatabaseSync(path.join(BACKUP_DIR, first.file), { readOnly: true });
  assert.equal(backedUp.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(backedUp.prepare('SELECT COUNT(*) AS count FROM companies').get().count, sourceCompanyCount);
  assert.equal(backedUp.prepare('SELECT COUNT(*) AS count FROM sales_docs').get().count, sourceSalesCount);
  backedUp.close();

  // Genera fechas representativas de 14 días, 8 domingos y 6 primeros de mes.
  const seedFile = path.join(BACKUP_DIR, first.file);
  const dates = [];
  for (let i = 0; i < 14; i++) dates.push(new Date(2026, 9, 14 - i, 12));
  for (let i = 1; i < 8; i++) dates.push(new Date(2026, 9, 11 - i * 7, 12));
  for (let i = 1; i < 6; i++) dates.push(new Date(2026, 9 - i, 1, 12));
  for (const [index, date] of dates.entries()) {
    const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}${String(index).padStart(2, '0')}`;
    const file = `devs_erp-${stamp}.db`;
    copyFileSync(seedFile, path.join(BACKUP_DIR, file));
    insert('backup_log', { file, size_bytes: statSync(path.join(BACKUP_DIR, file)).size, kind: 'auto', status: 'ok', created_at: date.toISOString() });
  }
  const expiredFile = 'devs_erp-20240101-120000.db';
  copyFileSync(seedFile, path.join(BACKUP_DIR, expiredFile));
  insert('backup_log', { file: expiredFile, size_bytes: statSync(path.join(BACKUP_DIR, expiredFile)).size, kind: 'auto', status: 'ok', created_at: '2024-01-01T12:00:00.000Z' });
  const expiredAnchor = path.join(BACKUP_DIR, `${expiredFile}.audit-anchor.json`);
  await import('node:fs').then(({ writeFileSync }) => writeFileSync(expiredAnchor, '{}'));
  const removed = applyRetention({ now: new Date(2026, 9, 14, 16) });
  const retained = listBackups().filter((row) => row.status === 'ok');
  assert.equal(retained.length, 25);
  assert.equal(retained.filter((row) => {
    const age = (new Date(2026, 9, 14).getTime() - new Date(row.created_at).setHours(0, 0, 0, 0)) / (24 * 60 * 60 * 1000);
    return age >= 0 && age < 14;
  }).length, 14);
  assert.equal(retained.filter((row) => new Date(row.created_at).getDay() === 0).length >= 8, true);
  assert.equal(retained.filter((row) => new Date(row.created_at).getDate() === 1).length >= 6, true);
  const newest = [...listBackups()].filter((row) => row.status === 'ok').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  assert.equal(retained.some((row) => row.file === newest.file), true, 'conserva el respaldo válido más reciente');
  assert.ok(removed.length > 0);
  assert.equal(readdirSync(BACKUP_DIR).includes(`${expiredFile}.audit-anchor.json`), false);

  const manual = await request('/backups', 'POST', {}, adminToken);
  assert.equal(manual.status, 201, JSON.stringify(manual.data));
  assert.equal(manual.data.kind, 'manual');
  const listing = await request('/backups', 'GET', undefined, adminToken);
  assert.equal(listing.status, 200);
  assert.ok(listing.data.backups.some((row) => row.file === manual.data.file));
  assert.equal(typeof listing.data.dir_configured, 'boolean');
  assert.ok(listing.data.next_due_at);

  insert('users', { company_id: companyId, name: 'Usuario común', email: 'common@test.local', password_hash: 'x', role: 'user' });
  const userId = get("SELECT id FROM users WHERE email='common@test.local'").id;
  insert('sessions', { token: 'common-token', token_hash: hashToken('common-token'), user_id: userId });
  assert.equal((await request('/backups', 'GET', undefined, 'common-token')).status, 403);
  for (const badName of ['../etc/passwd', '..%2Fetc%2Fpasswd', 'no-existe.db']) {
    assert.equal((await request(`/backups/${badName}/download`, 'GET', undefined, adminToken)).status, 404);
  }

  // Una escritura activa en otra conexión puede coincidir con VACUUM INTO.
  const writer = new DatabaseSync(process.env.DB_PATH);
  writer.exec('PRAGMA busy_timeout=5000');
  writer.exec('BEGIN IMMEDIATE');
  writer.prepare('UPDATE companies SET name=? WHERE id=?').run('Empresa concurrente', companyId);
  const releaseWriter = setTimeout(() => writer.exec('ROLLBACK'), 250);
  const concurrent = await createBackup({ kind: 'manual', now: new Date('2026-10-14T18:00:00.000Z') });
  assert.equal(concurrent.status, 'ok');
  clearTimeout(releaseWriter);
  if (writer.isTransaction) writer.exec('ROLLBACK');
  writer.close();
  // Un respaldo sin fila en el registro (p. ej. tras restaurar uno antiguo) toma la fecha del nombre
  const orphan = 'devs_erp-20991231-235959.db';
  const source = readdirSync(BACKUP_DIR).find((name) => /^devs_erp-\d{8}-\d{6}\.db$/.test(name));
  copyFileSync(path.join(BACKUP_DIR, source), path.join(BACKUP_DIR, orphan));
  const rows = listBackups();
  const found = rows.find((row) => row.file === orphan);
  assert.ok(found && Number.isFinite(Date.parse(found.created_at)), 'la fecha del archivo huérfano se deduce del nombre');
  assert.equal(new Date(found.created_at).getFullYear() >= 2099, true);
  const firstWithoutDate = rows.findIndex((row) => !row.created_at);
  assert.ok(firstWithoutDate === -1 || rows.slice(0, firstWithoutDate).every((row) => row.created_at), 'las entradas sin fecha van al final');
  rmSync(path.join(BACKUP_DIR, orphan), { force: true });

  // Carga temporal de 30 MiB: el event loop debe seguir ejecutando timers durante VACUUM e integrity_check.
  run('CREATE TABLE IF NOT EXISTS backup_perf_payload(value BLOB)');
  run('DELETE FROM backup_perf_payload');
  run('INSERT INTO backup_perf_payload(value) VALUES(zeroblob(30 * 1024 * 1024))');
  const snapshotPath = path.join(BACKUP_DIR, 'worker-snapshot-test.db');
  const snapshotWorker = new Worker(new URL('../src/backup-worker.js', import.meta.url), { workerData: { dbPath: process.env.DB_PATH, destination: snapshotPath } });
  const snapshot = await new Promise((resolve, reject) => {
    snapshotWorker.on('message', (message) => {
      if (message.phase === 'snapshot-ready') {
        tx(() => auditLog(companyId, { action: 'backup-after-snapshot', entity: 'test' }));
      } else resolve(message);
    });
    snapshotWorker.once('error', reject);
  });
  assert.equal(snapshot.ok, true);
  const snapshotDb = new DatabaseSync(snapshotPath, { readOnly: true });
  const snapshotHash = snapshotDb.prepare('SELECT hash FROM audit_log WHERE company_id=? ORDER BY id DESC LIMIT 1').get(companyId).hash;
  snapshotDb.close();
  const currentHash = get('SELECT hash FROM audit_log WHERE company_id=? ORDER BY id DESC LIMIT 1', companyId).hash;
  assert.equal(snapshot.chains[String(companyId)], snapshotHash);
  assert.notEqual(snapshotHash, currentHash, 'el anclaje worker excluye auditoría insertada después del VACUUM INTO');

  const badDestination = path.join(BACKUP_DIR, 'missing-parent', 'invalid.db');
  const failedWorker = new Worker(new URL('../src/backup-worker.js', import.meta.url), { workerData: { dbPath: process.env.DB_PATH, destination: badDestination } });
  const workerFailure = await new Promise((resolve, reject) => {
    failedWorker.on('message', (message) => { if (!message.phase) resolve(message); });
    failedWorker.once('error', reject);
  });
  assert.equal(workerFailure.ok, false);
  assert.match(workerFailure.error, /no such file|directory|unable to open/i);
  assert.equal(readdirSync(BACKUP_DIR).includes('invalid.db'), false);

  const delay = monitorEventLoopDelay({ resolution: 10 });
  delay.enable();
  let ticks = 0;
  const ticker = setInterval(() => { ticks += 1; }, 10);
  const large = await createBackup({ now: new Date('2026-10-14T19:00:00.000Z') });
  clearInterval(ticker);
  delay.disable();
  assert.equal(large.status, 'ok');
  assert.ok(ticks >= 3, `timer ejecutado ${ticks} veces durante el respaldo`);

  const order = [];
  const slowShip = async () => { order.push('start'); await new Promise((resolve) => setTimeout(resolve, 1000)); order.push('end'); };
  process.env.BACKUP_RCLONE_REMOTE = 'test:slow';
  const started = Date.now();
  const one = createBackup({ now: new Date('2026-10-14T20:00:00.000Z'), ship: slowShip });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const healthStart = Date.now();
  const health = await request('/health');
  assert.equal(health.status, 200);
  assert.ok(Date.now() - healthStart < 200, 'la API responde durante la subida simulada');
  const two = createBackup({ now: new Date('2026-10-14T20:00:00.000Z'), ship: slowShip });
  const [firstQueued, secondQueued] = await Promise.all([one, two]);
  delete process.env.BACKUP_RCLONE_REMOTE;
  assert.equal(firstQueued.status, 'ok');
  assert.equal(secondQueued.status, 'ok');
  assert.notEqual(firstQueued.file, secondQueued.file);
  assert.deepEqual(order, ['start', 'end', 'start', 'end']);
  assert.ok(Date.now() - started >= 1900);

  // El timeout mata el worker y registra error sin dejar copia parcial.
  const oldTimeout = process.env.BACKUP_WORKER_TIMEOUT_MS;
  process.env.BACKUP_WORKER_TIMEOUT_MS = '1';
  const timedOut = await createBackup({ now: new Date('2026-10-14T21:00:00.000Z') });
  if (oldTimeout === undefined) delete process.env.BACKUP_WORKER_TIMEOUT_MS; else process.env.BACKUP_WORKER_TIMEOUT_MS = oldTimeout;
  assert.equal(timedOut.status, 'error');
  assert.equal(readdirSync(BACKUP_DIR).includes(timedOut.file), false);
});
