import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { dbPath } from './db.js';
import { HttpError } from './lib.js';
import { parseCsvLine } from './lib/rnc-pure.js';
export { parseCsvLine };

export const registryPath = () => process.env.RNC_REGISTRY_PATH || path.join(path.dirname(dbPath), 'rnc_registry.db');
let connection; let signature; let metadata;
function reader() {
  const file = registryPath();
  let stat;
  try { stat = fs.statSync(file); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    connection?.close(); connection = null; signature = null; return null;
  }
  const next = `${file}:${stat.ino}:${stat.mtimeMs}:${stat.size}`;
  if (signature !== next) {
    connection?.close(); connection = null; signature = null;
    connection = new DatabaseSync(file, { readOnly: true });
    metadata = Object.fromEntries(connection.prepare('SELECT key,value FROM meta').all().map(({ key, value }) => [key, value]));
    signature = next;
  }
  return connection;
}
export function lookupRegistry(id) {
  const db = reader();
  const row = db?.prepare('SELECT * FROM registry WHERE rnc=?').get(id);
  return row ? { ...row, registry_imported_at: metadata.imported_at } : null;
}
export function suggestRegistry(prefix) {
  if (!/^\d{3,8}$/.test(prefix)) return [];
  const db = reader();
  return db?.prepare('SELECT rnc,name,status FROM (SELECT rnc,name,status FROM registry WHERE rnc >= ? AND rnc < ? ORDER BY rnc LIMIT 2000) WHERE length(rnc)=9 LIMIT 8')
    .all(prefix, prefix + ':') || [];
}
export function registryStatus() {
  if (!reader()) return { available: false, rows: 0, source_name: null, imported_at: null, skipped: {}, encoding: null };
  return { available: true, rows: Number(metadata.rows), source_name: metadata.source_name, imported_at: metadata.imported_at, skipped: JSON.parse(metadata.skipped), encoding: metadata.encoding };
}
let job = null;
export const registryJob = () => job ? { ...job } : null;
export function reserveImport() {
  if (job?.state === 'running') throw new HttpError(409, 'Ya hay una importación del padrón en curso.');
  job = { state: 'running', rows_done: 0, message: 'Recibiendo archivo…', started_at: new Date().toISOString(), finished_at: null };
  return registryJob();
}
export function failImport(message) {
  job = { ...job, state: 'error', message, finished_at: new Date().toISOString() };
}
export function importRegistry({ input, sourceName, importedBy, onFinished = () => {} }) {
  if (job?.state !== 'running') reserveImport();
  const destination = registryPath();
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  let worker; let completed = false; let result;
  const finish = (data) => {
    if (completed) return;
    completed = true;
    for (const file of [input, temporary, `${temporary}-journal`]) {
      try { fs.rmSync(file, { force: true }); }
      catch (error) { console.error('No se pudo limpiar un archivo de importación del padrón.', error); }
    }
    if (data.ok) job = { ...job, state: 'ok', rows_done: data.rows, message: 'Importación completada.', finished_at: new Date().toISOString() };
    else failImport(data.message || 'No se pudo importar el padrón.');
    try { onFinished({ state: job?.state, rows: data.rows || 0, skipped: data.skipped || {} }); }
    catch (error) { console.error('Falló la notificación de importación del padrón.', error); }
  };
  try {
    worker = new Worker(new URL('./rnc-registry-worker.js', import.meta.url), {
      workerData: { input, destination, temporary, sourceName, importedBy },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    worker.on('message', (data) => {
      if (completed || !data || typeof data !== 'object') return;
      if (data.progress !== undefined) {
        if (job?.state === 'running') { job.rows_done = data.progress; job.message = 'Importando…'; }
      }
      else result = data;
    });
    worker.on('error', () => { result = { ok: false }; });
    worker.on('exit', (code) => finish(code === 0 && result ? result : { ok: false }));
  } catch { finish({ ok: false }); }
  return registryJob();
}
