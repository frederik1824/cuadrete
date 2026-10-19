#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BACKUP_DIR } from '../server/src/backup.js';
import { decryptBackup } from '../server/src/backup-offsite.js';

const date = new Date().toISOString();
const stamp = date.replaceAll(':', '-').replaceAll('.', '-');
const reportDir = path.resolve(process.env.RESTORE_DRILL_REPORT_DIR || 'docs/bitacora-respaldos');
const reportPath = path.join(reportDir, `ensayo-${stamp}.json`);
fs.mkdirSync(reportDir, { recursive: true, mode: 0o700 });
const files = fs.readdirSync(BACKUP_DIR)
  .filter((name) => /^devs_erp-\d{8}-\d{6}\.db(?:\.enc)?$/.test(name))
  .sort()
  .reverse();
const backup = files[0] || null;
const report = { date, backup, status: 'error' };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devs-restore-drill-'));
const restoredPath = path.join(dir, 'restored.db');

function tableCounts(file) {
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    const names = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all().map((row) => row.name);
    return Object.fromEntries(names.map((name) => {
      const safeName = name.replaceAll('"', '""');
      const count = database.prepare(`SELECT COUNT(*) AS n FROM "${safeName}"`).get().n;
      return [name, Number(count)];
    }));
  } finally { database.close(); }
}

try {
  if (!backup) throw new Error(`No hay respaldos disponibles en ${BACKUP_DIR}.`);
  const source = path.join(BACKUP_DIR, backup);
  if (source.endsWith('.enc')) decryptBackup(source, restoredPath);
  else fs.copyFileSync(source, restoredPath);

  const integrity = new DatabaseSync(restoredPath, { readOnly: true });
  try {
    if (integrity.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok')
      throw new Error('El respaldo más reciente no pasa integrity_check.');
  } finally { integrity.close(); }

  const counts = tableCounts(restoredPath);
  report.integrity = 'ok';
  report.table_counts = counts;
  report.compared_to_source = !backup.endsWith('.enc');
  if (!backup.endsWith('.enc')) {
    const sourceCounts = tableCounts(source);
    report.source_table_counts = sourceCounts;
    report.counts_match = JSON.stringify(sourceCounts) === JSON.stringify(counts);
    if (!report.counts_match) throw new Error('Los conteos de tablas no coinciden entre respaldo y restauración.');
  }
  report.status = 'ok';
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  console.log(`Ensayo de restauración correcto. Informe: ${reportPath}`);
} catch (error) {
  report.error = error.message;
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  console.error(`Ensayo de restauración fallido. Informe: ${reportPath}`);
  throw error;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
