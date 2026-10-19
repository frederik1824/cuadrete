import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';
import { shipBackup } from './backup-offsite.js';
import { recordSchedulerError } from './ops-state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'));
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

function timestampFor(date) {
  const part = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}${part(date.getSeconds())}`;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function createBackup({ kind = 'manual', now = new Date() } = {}) {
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
    const escaped = destination.replaceAll("'", "''");
    let attempts = 0;
    while (true) {
      try {
        db.exec(`VACUUM INTO '${escaped}'`);
        break;
      } catch (error) {
        if (error.code !== 'ERR_SQLITE_ERROR' || error.errcode !== 5 || attempts >= 20) throw error;
        attempts += 1;
        await wait(100);
      }
    }
    if (!integrityOk(destination)) throw new Error('La verificación de integridad del respaldo falló.');
    backupVerified = true;
    if (process.env.BACKUP_RCLONE_REMOTE) shipBackup(destination);
    const size_bytes = fs.statSync(destination).size;
    return await logBackup({ file, size_bytes, kind, status: 'ok', created_at: backupTime.toISOString() });
  } catch (error) {
    if (!backupVerified) {
      try { fs.rmSync(destination, { force: true }); } catch { /* El archivo ya no existe. */ }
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
    };
  });
  for (const row of logged) {
    if (row.status === 'error') results.push({ file: row.file, size_bytes: row.size_bytes, created_at: row.created_at, kind: row.kind, status: row.status });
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
    removed.push(row.file);
  }
  return removed;
}

export function startBackupScheduler() {
  const check = async () => {
    try {
      const latest = listBackups().filter(isValidBackup).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
      if (!latest || Date.now() - Date.parse(latest.created_at) >= dayMs) {
        await createBackup({ kind: 'auto' });
        applyRetention();
      }
    } catch (error) {
      recordSchedulerError(error.message);
      console.error('Error al programar respaldos automáticos:', error);
    }
  };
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
