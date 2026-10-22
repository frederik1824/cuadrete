import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';
import { shipBackup } from './backup-offsite.js';
import { recordSchedulerError } from './ops-state.js';
import { Worker } from 'node:worker_threads';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'));
export const EXTERNAL_OK = 'externo: correcto';
export const EXTERNAL_PENDING = 'externo: pendiente';
const filePattern = /^devs_erp-\d{8}-\d{6}\.db$/;
const dayMs = 24 * 60 * 60 * 1000;

function ensureBackupDir() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(BACKUP_DIR, 0o700); } catch { /* Permisos administrados por el sistema. */ }
}

async function logBackup(entry) {
  let result;
  for (let attempt = 0; ; attempt += 1) {
    try {
      result = db.prepare(`INSERT INTO backup_log (file, size_bytes, kind, status, detail, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(
        entry.file ?? null, entry.size_bytes ?? null, entry.kind, entry.status,
        entry.detail ?? null, entry.created_at ?? new Date().toISOString(),
      );
      break;
    } catch (error) {
      if (error.errcode !== 5 || attempt >= 20) throw error;
      await wait(100);
    }
  }
  return db.prepare('SELECT * FROM backup_log WHERE id=?').get(result.lastInsertRowid);
}

function integrityOk(filePath) {
  const copy = new DatabaseSync(filePath, { readOnly: true });
  try {
    return copy.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok';
  } finally {
    copy.close();
  }
}

function boundedTimeout(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function snapshotBackup(destination) {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'devs_erp.db');
  const timeout = boundedTimeout('BACKUP_WORKER_TIMEOUT_MS', 600000);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./backup-worker.js', import.meta.url), { workerData: { dbPath, destination } });
    let settled = false;
    const timer = setTimeout(() => {
      worker.terminate().finally(() => finish(new Error('El trabajador de respaldo superó el tiempo límite.')));
    }, timeout);
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(result);
    };
    worker.on('message', (result) => {
      if (result.phase === 'snapshot-ready') return;
      result.ok ? finish(null, result) : finish(Object.assign(new Error(result.error), { code: result.code, errcode: result.errcode }));
    });
    worker.once('error', (error) => finish(error));
    worker.once('exit', (code) => { if (code !== 0) finish(new Error(`El trabajador de respaldo terminó con código ${code}.`)); });
  });
}

function timestampFor(date) {
  const part = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}${part(date.getSeconds())}`;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

let backupQueue = Promise.resolve();
function enqueueBackup(job) {
  const run = backupQueue.then(job);
  backupQueue = run.catch(() => {});
  return run;
}
export function createBackup(options = {}) {
  return enqueueBackup(() => createBackupUnlocked(options));
}

async function createBackupUnlocked({ kind = 'manual', now = new Date(), ship = shipBackup, statfs = fs.statfsSync } = {}) {
  if (!['auto', 'manual'].includes(kind)) throw new TypeError('Tipo de respaldo inválido.');
  ensureBackupDir();
  let backupTime = new Date(now);
  let file = `devs_erp-${timestampFor(backupTime)}.db`;
  while (fs.existsSync(path.join(BACKUP_DIR, file))) {
    backupTime = new Date(backupTime.getTime() + 1000);
    file = `devs_erp-${timestampFor(backupTime)}.db`;
  }
  const destination = path.join(BACKUP_DIR, file);
  let backupVerified = false;
  try {
    const disk = statfs(BACKUP_DIR);
    const unit = Number(disk.bsize ?? disk.frsize);
    const free = Number(disk.bavail ?? disk.bfree) * unit;
    const total = Number(disk.blocks) * unit;
    const dbFile = process.env.DB_PATH || path.join(__dirname, '..', 'devs_erp.db');
    const threshold = Number(process.env.ALERT_DISK_FREE_PERCENT || 0.1);
    if (free < 1.5 * fs.statSync(dbFile).size || total <= 0 || free / total < threshold)
      throw new Error('Espacio insuficiente para el respaldo');
    let snapshot;
    for (let attempts = 0; ; attempts += 1) {
      try { snapshot = await snapshotBackup(destination); break; }
      catch (error) {
        if (error.errcode !== 5 || attempts >= 20) throw error;
        await wait(100);
      }
    }
    fs.writeFileSync(`${destination}.audit-anchor.json`, JSON.stringify({ created_at: backupTime.toISOString(), schema_version: snapshot.schema_version, chains: snapshot.chains }, null, 2), { mode: 0o600, flag: 'wx' });
    backupVerified = true;
    let detail = null;
    if (process.env.BACKUP_RCLONE_REMOTE) {
      try { await ship(destination); detail = EXTERNAL_OK; }
      catch (error) { detail = `${EXTERNAL_PENDING} — ${String(error?.message || error).slice(0, 300)}`; }
    }
    const size_bytes = snapshot.size_bytes;
    const entry = await logBackup({ file, size_bytes, kind, status: 'ok', detail, created_at: backupTime.toISOString() });
    if (detail?.startsWith(EXTERNAL_PENDING)) pendingRetries.set(entry.id, { attempts: 1, nextAt: new Date(now).getTime() + 15 * 60 * 1000 });
    return entry;
  } catch (error) {
    if (!backupVerified) {
      try { fs.rmSync(destination, { force: true }); } catch { /* El archivo ya no existe. */ }
      try { fs.rmSync(`${destination}.audit-anchor.json`, { force: true }); } catch { /* Limpieza del anclaje parcial. */ }
    }
    console.error('Error al crear respaldo de la base de datos:', error);
    return await logBackup({ file, kind, status: 'error', detail: error.message, created_at: backupTime.toISOString() });
  }
}

export function listBackups() {
  ensureBackupDir();
  const logged = db.prepare('SELECT * FROM backup_log ORDER BY created_at DESC, id DESC').all();
  const rowsByFile = new Map();
  for (const row of logged) {
    if (row.file && !rowsByFile.has(row.file)) rowsByFile.set(row.file, row);
  }
  const files = fs.readdirSync(BACKUP_DIR).filter((name) => filePattern.test(name));
  const results = files.map((file) => {
    const stat = fs.statSync(path.join(BACKUP_DIR, file));
    const record = rowsByFile.get(file);
    // Sin fila en el registro (p. ej. tras restaurar un respaldo antiguo): la fecha sale del nombre del archivo
    const stamp = file.match(/^devs_erp-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.db$/);
    const created_at = record?.created_at || (stamp ? new Date(`${stamp[1]}-${stamp[2]}-${stamp[3]}T${stamp[4]}:${stamp[5]}:${stamp[6]}`).toISOString() : null);
    return {
      file,
      size_bytes: stat.size,
      created_at,
      kind: record?.kind || 'auto',
      status: record?.status || 'ok',
      detail: record?.detail ?? null,
    };
  });
  for (const row of logged) {
    if (row.status === 'error') results.push({ file: row.file, size_bytes: row.size_bytes, created_at: row.created_at, kind: row.kind, status: row.status, detail: row.detail ?? null });
  }
  // Más recientes primero; las entradas sin fecha van al final
  return results.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
}

// Comprobación barata (existe y se registró como correcto). La integridad ya se verificó al crear la copia;
// la revisión a fondo se reserva al respaldo más reciente para no leer toda la carpeta cada hora.
function isValidBackup(row) {
  if (row.status !== 'ok' || !row.file || !filePattern.test(row.file)) return false;
  try { return fs.statSync(path.join(BACKUP_DIR, row.file)).isFile(); } catch { return false; }
}

function isIntact(row) {
  try { return integrityOk(path.join(BACKUP_DIR, row.file)); } catch { return false; }
}

function dateAtMidnight(value) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

export function applyRetention({ now = new Date() } = {}) {
  const valid = listBackups().filter(isValidBackup).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (!valid.length) return [];
  // Nunca se borra el último respaldo íntegro (el más reciente que pase la revisión a fondo)
  const newestIntact = valid.find(isIntact);
  const keep = new Set([valid[0].file]);
  if (newestIntact) keep.add(newestIntact.file);
  const newestPending = valid.find((row) => String(row.detail || '').startsWith(EXTERNAL_PENDING));
  if (newestPending) keep.add(newestPending.file);
  const dayCounts = new Set();
  const weekCounts = new Set();
  const monthCounts = new Set();
  const today = dateAtMidnight(now).getTime();
  const currentWeek = Math.floor(today / (7 * dayMs));
  const currentMonth = now.getFullYear() * 12 + now.getMonth();
  for (const row of valid) {
    const date = new Date(row.created_at);
    if (!Number.isFinite(date.getTime())) continue;
    const midnight = dateAtMidnight(date);
    const ageDays = Math.floor((today - midnight.getTime()) / dayMs);
    const dayKey = midnight.toISOString().slice(0, 10);
    if (ageDays >= 0 && ageDays < 14 && !dayCounts.has(dayKey)) {
      dayCounts.add(dayKey);
      keep.add(row.file);
    }
    const week = Math.floor(midnight.getTime() / (7 * dayMs));
    const ageWeeks = currentWeek - week;
    const sunday = midnight.getDay() === 0;
    if (sunday && ageWeeks >= 0 && ageWeeks < 8 && !weekCounts.has(week)) {
      weekCounts.add(week);
      keep.add(row.file);
    }
    const monthKey = date.getFullYear() * 12 + date.getMonth();
    const ageMonths = currentMonth - monthKey;
    if (date.getDate() === 1 && ageMonths >= 0 && ageMonths < 6 && !monthCounts.has(monthKey)) {
      monthCounts.add(monthKey);
      keep.add(row.file);
    }
  }
  const removed = [];
  for (const row of valid) {
    if (keep.has(row.file)) continue;
    fs.rmSync(path.join(BACKUP_DIR, row.file), { force: true });
    fs.rmSync(`${path.join(BACKUP_DIR, row.file)}.audit-anchor.json`, { force: true });
    removed.push(row.file);
  }
  return removed;
}

export function retryPendingShipments(options = {}) {
  return enqueueBackup(() => retryPendingShipmentsUnlocked(options));
}

async function retryPendingShipmentsUnlocked({ now = new Date(), ship = shipBackup } = {}) {
  const pending = listBackups().filter((row) => row.status === 'ok' && String(row.detail || '').startsWith(EXTERNAL_PENDING) && row.file && fs.existsSync(path.join(BACKUP_DIR, row.file)))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (!pending) return null;
  const id = db.prepare('SELECT id FROM backup_log WHERE file=? AND status=? ORDER BY created_at DESC, id DESC LIMIT 1').get(pending.file, 'ok')?.id;
  if (!id) return null;
  const current = new Date(now).getTime();
  const retry = pendingRetries.get(id);
  if (retry && current < retry.nextAt) return null;
  try {
    await ship(path.join(BACKUP_DIR, pending.file));
    db.prepare('UPDATE backup_log SET detail=? WHERE id=?').run(EXTERNAL_OK, id);
    pendingRetries.delete(id);
    return EXTERNAL_OK;
  } catch (error) {
    const attempts = (retry?.attempts || 0) + 1;
    const delay = Math.min(6 * 60 * 60 * 1000, 15 * 60 * 1000 * (2 ** (attempts - 1)));
    pendingRetries.set(id, { attempts, nextAt: current + delay });
    db.prepare('UPDATE backup_log SET detail=? WHERE id=?').run(`${EXTERNAL_PENDING} — ${String(error?.message || error).slice(0, 300)}`, id);
    recordSchedulerError(error.message);
    console.error('Error al enviar respaldo pendiente:', error);
    return null;
  }
}

const pendingRetries = new Map();

export async function runBackupCycle({ now = new Date(), ship, statfs } = {}) {
    try {
      const latest = listBackups().filter(isValidBackup).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
      if (!latest || new Date(now).getTime() - Date.parse(latest.created_at) >= dayMs) {
        await createBackup({ kind: 'auto', now, ...(ship ? { ship } : {}), ...(statfs ? { statfs } : {}) });
        applyRetention({ now });
      }
      await retryPendingShipments({ now, ...(ship ? { ship } : {}) });
    } catch (error) {
      recordSchedulerError(error.message);
      console.error('Error al programar respaldos automáticos:', error);
    }
}

export function startBackupScheduler() {
  const check = () => runBackupCycle();
  const initial = setTimeout(() => {
    check().catch((error) => console.error('Error al iniciar respaldos automáticos:', error));
    setInterval(() => check().catch((error) => { recordSchedulerError(error.message); console.error('Error en respaldos automáticos:', error); }), 60 * 60 * 1000).unref();
  }, 30 * 1000);
  initial.unref();
  return initial;
}

export function backupDirectoryConfigured() {
  try { fs.accessSync(BACKUP_DIR, fs.constants.W_OK); return true; } catch { return false; }
}
