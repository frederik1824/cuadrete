import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultDb = process.env.DB_PATH || path.join(root, 'server', 'devs_erp.db');
const defaultOut = process.env.BACKUP_DIR || path.join(root, 'server', 'backups');
const args = process.argv.slice(2);
let source = defaultDb;
let outDir = defaultOut;
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === '--out') {
    if (!args[index + 1]) throw new Error('Falta el directorio después de --out.');
    outDir = path.resolve(args[++index]);
  } else if (!args[index].startsWith('--')) source = path.resolve(args[index]);
  else throw new Error(`Opción desconocida: ${args[index]}`);
}

function timestamp(date) {
  const p = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

let db;
let destination;
try {
  if (!fs.statSync(source).isFile()) throw new Error(`No existe la base origen: ${source}`);
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const disk = fs.statfsSync(outDir);
  const unit = Number(disk.bsize ?? disk.frsize);
  const free = Number(disk.bavail ?? disk.bfree) * unit;
  const total = Number(disk.blocks) * unit;
  const threshold = Number(process.env.ALERT_DISK_FREE_PERCENT || 0.1);
  if (free < 1.5 * fs.statSync(source).size || total <= 0 || free / total < threshold)
    throw new Error('Espacio insuficiente para el respaldo pre despliegue.');
  const file = `predeploy-${timestamp(new Date())}.db`;
  destination = path.join(outDir, file);
  const hashPath = `${destination}.sha256`;
  if (fs.existsSync(destination) || fs.existsSync(hashPath)) throw new Error(`El destino ya existe; no se sobrescribe: ${destination}`);
  db = new DatabaseSync(source, { readOnly: true });
  db.exec(`VACUUM INTO '${destination.replaceAll("'", "''")}'`);
  fs.chmodSync(destination, 0o600);
  const verify = new DatabaseSync(destination, { readOnly: true });
  try {
    if (verify.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('PRAGMA integrity_check no devolvió ok.');
  } finally { verify.close(); }
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(destination)).digest('hex');
  const hashFd = fs.openSync(hashPath, 'wx', 0o600);
  try { fs.writeFileSync(hashFd, `${sha256}  ${path.basename(destination)}\n`); } finally { fs.closeSync(hashFd); }
  process.stdout.write(`${JSON.stringify({ archivo: destination, bytes: fs.statSync(destination).size, sha256, integridad: 'ok' })}\n`);
} catch (error) {
  if (destination) {
    try { fs.rmSync(destination, { force: true }); } catch { /* error original */ }
    try { fs.rmSync(`${destination}.sha256`, { force: true }); } catch { /* error original */ }
  }
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
} finally { db?.close(); }
