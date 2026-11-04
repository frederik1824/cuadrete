import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { heavyRowQueries, serializeRows } from './heavy-queries.js';

const db = new DatabaseSync(workerData.dbPath, { readOnly: true });
const configured = Number(process.env.DB_BUSY_TIMEOUT_MS);
const busyTimeout = Number.isSafeInteger(configured) && configured >= 0 && configured <= 60000 ? configured : 5000;
db.exec(`PRAGMA busy_timeout=${busyTimeout}`);
const access = {
  iterate: (sql, ...params) => db.prepare(sql).iterate(...params),
  get: (sql, ...params) => db.prepare(sql).get(...params),
};
parentPort.on('message', ({ jobId, name, params }) => {
  if (!Object.hasOwn(heavyRowQueries, name) || !Number.isSafeInteger(params?.cid) || params.cid <= 0) {
    parentPort.postMessage({ jobId, error: 'Solicitud de reporte inválida.' });
    return;
  }
  try {
    db.exec('BEGIN');
    const { rows, total } = heavyRowQueries[name](access, params);
    const json = serializeRows(rows);
    db.exec('COMMIT');
    parentPort.postMessage({ jobId, json, total });
  } catch {
    try { db.exec('ROLLBACK'); } catch { /* No transaction to roll back. */ }
    parentPort.postMessage({ jobId, error: 'No se pudo generar el reporte.' });
  }
});
