#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { decryptBackup } from '../server/src/backup-offsite.js';

const args = process.argv.slice(2);
const source = args.find((arg) => !arg.startsWith('--'));
const target = args[args.indexOf('--to') + 1];
const confirm = args.includes('--confirm');
if (!source || !target) throw new Error('Uso: node scripts/restore.mjs respaldo.db[.enc] --to /ruta/destino.db [--confirm]');
const resolvedTarget = path.resolve(target);
const livePath = path.resolve(process.env.DB_PATH || 'server/devs_erp.db');
if (resolvedTarget === livePath && !confirm) throw new Error('Para reemplazar la base viva debes indicar --confirm.');
if (fs.existsSync(resolvedTarget)) throw new Error(`El destino ya existe: ${resolvedTarget}`);
fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true, mode: 0o700 });
const resolvedSource = path.resolve(source);
const temporary = `${resolvedTarget}.restore-${process.pid}`;
try {
  if (resolvedSource.endsWith('.enc')) decryptBackup(resolvedSource, temporary);
  else fs.copyFileSync(resolvedSource, temporary, fs.constants.COPYFILE_EXCL);
  const restored = new DatabaseSync(temporary, { readOnly: true });
  try {
    if (restored.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('La integridad de la base restaurada falló.');
  } finally { restored.close(); }
  fs.renameSync(temporary, resolvedTarget);
  console.log(`Base restaurada y verificada en ${resolvedTarget}`);
} catch (error) {
  fs.rmSync(temporary, { force: true });
  throw error;
}
