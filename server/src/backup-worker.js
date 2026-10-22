import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

let copy;
try {
  const configuredBusyTimeout = Number(process.env.DB_BUSY_TIMEOUT_MS);
  const busyTimeout = Number.isSafeInteger(configuredBusyTimeout) && configuredBusyTimeout >= 0 && configuredBusyTimeout <= 60000 ? configuredBusyTimeout : 5000;
  const source = new DatabaseSync(workerData.dbPath);
  source.exec(`PRAGMA busy_timeout=${busyTimeout}`);
  try {
    const escaped = workerData.destination.replaceAll("'", "''");
    source.exec(`VACUUM INTO '${escaped}'`);
  } finally { source.close(); }
  parentPort.postMessage({ phase: 'snapshot-ready' });
  copy = new DatabaseSync(workerData.destination, { readOnly: true });
  copy.exec(`PRAGMA busy_timeout=${busyTimeout}`);
  const integrity = copy.prepare('PRAGMA integrity_check').get()?.integrity_check;
  if (integrity !== 'ok') throw new Error('La verificación de integridad del respaldo falló.');
  const schema_version = Number(copy.prepare('PRAGMA user_version').get().user_version);
  const tableExists = copy.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='audit_log'").get();
  const chains = tableExists ? Object.fromEntries(copy.prepare(`SELECT a.company_id,a.hash FROM audit_log a JOIN (SELECT company_id,MAX(id) AS id FROM audit_log GROUP BY company_id) latest ON latest.company_id=a.company_id AND latest.id=a.id ORDER BY a.company_id`).all().map((row) => [String(row.company_id), row.hash])) : {};
  copy.close();
  parentPort.postMessage({ ok: true, size_bytes: fs.statSync(workerData.destination).size, schema_version, chains });
} catch (error) {
  try { copy?.close(); } catch { /* ignore */ }
  parentPort.postMessage({ ok: false, error: error.message, code: error.code, errcode: error.errcode });
}
