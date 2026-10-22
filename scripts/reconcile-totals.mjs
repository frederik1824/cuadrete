#!/usr/bin/env node
// Conciliación de totales de solo lectura. Uso: node scripts/reconcile-totals.mjs [ruta.db] [--json]
// La base se abre con readOnly: no escribe, no migra, no toma el candado de escritura.
// Código de salida: 0 sin hallazgos, 1 con hallazgos, 2 si no pudo ejecutarse (apto para cron/alertas).
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { reconcile } from '../server/src/reconcile.js';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const target = args.find((a) => !a.startsWith('--')) || process.env.DB_PATH || 'server/devs_erp.db';
const file = path.resolve(target);

let database;
try {
  database = new DatabaseSync(file, { readOnly: true });
  const result = reconcile(database);
  if (asJson) console.log(JSON.stringify({ database: path.basename(file), at: new Date().toISOString(), ...result }, null, 2));
  else {
    console.log(`Conciliación de ${path.basename(file)} — ${result.ok ? 'SIN HALLAZGOS' : `${result.findings} hallazgo(s)`}`);
    for (const c of result.checks) {
      console.log(`${c.count ? '✗' : '✓'} ${c.title}${c.count ? ` — ${c.count} en ${c.companies} empresa(s)` : ''}`);
      for (const row of c.sample) console.log(`    ${JSON.stringify(row)}`);
    }
  }
  process.exitCode = result.ok ? 0 : 1;
} catch (error) {
  console.error(`No se pudo conciliar: ${error.message}`);
  process.exitCode = 2;
} finally {
  database?.close();
}
