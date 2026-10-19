#!/usr/bin/env node
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const source = path.resolve(process.argv[2] || process.env.DB_PATH || 'server/devs_erp.db');
const target = path.resolve(process.argv[3] || process.env.STAGING_DB_PATH || 'server/staging.db');
if (source === target) throw new Error('La base de origen y destino deben ser distintas.');
if (fs.existsSync(target)) throw new Error(`El destino ya existe: ${target}`);
fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
const input = new DatabaseSync(source, { readOnly: true });
try { input.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`); }
finally { input.close(); }
const db = new DatabaseSync(target);
const pii = {
  email: (rowid) => `'staging+' || ${rowid} || '@example.invalid'`,
  name: (rowid) => `'Registro de prueba ' || ${rowid}`,
  trade_name: (rowid) => `'Comercial de prueba ' || ${rowid}`,
  rnc: (rowid) => `printf('%09d', ${rowid})`,
  identification: (rowid) => `printf('%011d', ${rowid})`,
  phone: (rowid) => `'809555' || printf('%04d', ${rowid} % 10000)`,
  mobile: (rowid) => `'829555' || printf('%04d', ${rowid} % 10000)`,
  address: (rowid) => `'Dirección de prueba ' || ${rowid}`,
};
try {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  for (const { name } of tables) {
    const safeTable = `"${name.replaceAll('"', '""')}"`;
    const columns = new Set(db.prepare(`PRAGMA table_info(${safeTable})`).all().map((column) => column.name));
    for (const [column, expression] of Object.entries(pii)) {
      if (!columns.has(column)) continue;
      db.exec(`UPDATE ${safeTable} SET "${column}"=${expression('rowid')}`);
    }
    if (columns.has('ecf_settings')) db.exec(`UPDATE ${safeTable} SET ecf_settings='{}'`);
    if (columns.has('mail_settings')) db.exec(`UPDATE ${safeTable} SET mail_settings='{}'`);
    if (name === 'users' && columns.has('password_hash')) {
      const users = db.prepare(`SELECT rowid FROM ${safeTable}`).all();
      const updatePassword = db.prepare(`UPDATE ${safeTable} SET password_hash=? WHERE rowid=?`);
      for (const user of users) {
        const salt = crypto.randomBytes(16).toString('hex');
        const randomPassword = crypto.randomBytes(32).toString('base64url');
        const hash = crypto.scryptSync(randomPassword, salt, 64).toString('hex');
        updatePassword.run(`${salt}:${hash}`, user.rowid);
      }
    }
    if (name === 'users') {
      for (const column of ['reset_token_hash', 'email_verification_token_hash', 'email_verification_expires_at']) {
        if (columns.has(column)) db.exec(`UPDATE ${safeTable} SET "${column}"=NULL`);
      }
    }
  }
  for (const sensitiveTable of ['sessions', 'user_mfa', 'user_invitations']) {
    if (tables.some((table) => table.name === sensitiveTable)) db.exec(`DELETE FROM "${sensitiveTable}"`);
  }
} finally { db.close(); }
console.log(`Copia de staging anonimizada y sin credenciales de usuarios, sesiones, correo o e-CF: ${target}`);
