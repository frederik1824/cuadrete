import fs from 'node:fs';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { parseCsvLine, isValidRnc, isValidCedula } from './lib/rnc-pure.js';

const formatError = 'El archivo no tiene el formato del padrón de RNC de la DGII.';
const expected = ['RNC', 'RAZON SOCIAL', 'ACTIVIDAD ECONOMICA', 'FECHA DE INICIO OPERACIONES', 'ESTADO', 'REGIMEN DE PAGO'];
const normalize = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toUpperCase();
function date(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const [, d, m, y] = match; const year = Number(y);
  const parsed = new Date(Date.UTC(year, Number(m) - 1, Number(d)));
  return year >= 1900 && year <= new Date().getFullYear() + 1 && parsed.getUTCFullYear() === year && parsed.getUTCMonth() === Number(m) - 1 && parsed.getUTCDate() === Number(d) ? `${y}-${m}-${d}` : null;
}
let db;
try {
  const { input, destination, temporary, sourceName, importedBy } = workerData;
  const probe = Buffer.alloc(4096); const fd = fs.openSync(input, 'r');
  let length;
  try { length = fs.readSync(fd, probe, 0, probe.length, 0); } finally { fs.closeSync(fd); }
  const header = probe.subarray(0, length).toString('utf8').split('\n')[0];
  const encoding = header.startsWith('\ufeff') || header.includes('RAZÓN') ? 'utf8' : 'latin1';
  fs.closeSync(fs.openSync(temporary, 'wx', 0o600));
  db = new DatabaseSync(temporary);
  db.exec('CREATE TABLE registry (rnc TEXT PRIMARY KEY, name TEXT NOT NULL, activity TEXT, start_date TEXT, status TEXT, regime TEXT) WITHOUT ROWID; CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);');
  const insert = db.prepare('INSERT OR REPLACE INTO registry VALUES(?,?,?,?,?,?)');
  const exists = db.prepare('SELECT 1 FROM registry WHERE rnc=?');
  const skipped = { invalid_length: 0, invalid_rnc: 0, invalid_cedula: 0, invalid_date: 0, duplicates: 0, malformed: 0 };
  let first = true; let processed = 0; let batch = 0;
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(input);
  stream.on('data', (chunk) => hash.update(chunk));
  // TextDecoder also preserves Windows-1252 punctuation in the Latin-1 source.
  const decoder = new TextDecoder(encoding === 'latin1' ? 'windows-1252' : 'utf-8');
  async function* decoded() { for await (const chunk of stream) yield decoder.decode(chunk, { stream: true }); yield decoder.decode(); }
  const lines = readline.createInterface({ input: (await import('node:stream')).Readable.from(decoded()), crlfDelay: Infinity });
  db.exec('BEGIN');
  for await (const line of lines) {
    if (first) {
      first = false;
      let columns;
      try { columns = parseCsvLine(line.replace(/^\ufeff/, '')).map(normalize); } catch { throw new Error(formatError); }
      if (columns.length !== 6 || columns.some((value, i) => value !== expected[i])) throw new Error(formatError);
      continue;
    }
    if (!line.trim()) continue;
    processed++;
    if (processed % 20000 === 0) parentPort.postMessage({ progress: processed });
    let fields;
    try { fields = parseCsvLine(line).map((s) => s.trim()); } catch { skipped.malformed++; continue; }
    if (fields.length !== 6) { skipped.malformed++; continue; }
    const [raw, name, activity, start, status, regime] = fields;
    const rnc = raw.replace(/\D/g, '');
    if (![9, 11].includes(rnc.length)) { skipped.invalid_length++; continue; }
    if (!(rnc.length === 9 ? isValidRnc(rnc) : isValidCedula(rnc))) { skipped[rnc.length === 9 ? 'invalid_rnc' : 'invalid_cedula']++; continue; }
    const startDate = date(start);
    if (start && !startDate) skipped.invalid_date++;
    if (exists.get(rnc)) skipped.duplicates++;
    insert.run(rnc, name, activity, startDate, status, regime);
    if (++batch === 5000) { db.exec('COMMIT; BEGIN'); batch = 0; }
  }
  if (first) throw new Error(formatError);
  db.exec('COMMIT');
  const rows = Number(db.prepare('SELECT COUNT(*) AS n FROM registry').get().n);
  const configured = Number(process.env.RNC_REGISTRY_MIN_ROWS ?? 50000);
  const minimum = Number.isSafeInteger(configured) && configured >= 0 ? configured : 50000;
  if (rows < minimum) throw new Error(`El padrón debe contener al menos ${minimum} registros válidos.`);
  const meta = { source_name: sourceName, sha256: hash.digest('hex'), imported_at: new Date().toISOString(), imported_by: String(importedBy), rows: String(rows), skipped: JSON.stringify(skipped), encoding };
  const putMeta = db.prepare('INSERT INTO meta VALUES(?,?)');
  db.exec('BEGIN');
  for (const [key, value] of Object.entries(meta)) putMeta.run(key, value);
  db.exec('COMMIT');
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('La verificación de integridad del padrón falló.');
  db.close(); db = null;
  fs.renameSync(temporary, destination);
  parentPort.postMessage({ ok: true, rows, skipped });
} catch (error) {
  try { db?.close(); } catch { /* rollback on close */ }
  const safe = error.message === formatError || error.message.startsWith('El padrón debe contener') || error.message === 'La verificación de integridad del padrón falló.';
  parentPort.postMessage({ ok: false, message: safe ? error.message : 'No se pudo importar el padrón.' });
}
