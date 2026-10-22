import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';

const MAGIC = Buffer.from('DEVSERP1');
const OUTPUT_LIMIT = 1024 * 1024;

function encryptionKey() {
  const raw = String(process.env.BACKUP_ENCRYPTION_KEY || '');
  if (!raw) throw new Error('Falta configurar BACKUP_ENCRYPTION_KEY para cifrar respaldos.');
  if (/^[a-f0-9]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  const decoded = Buffer.from(raw, 'base64');
  if (decoded.length === 32) return decoded;
  throw new Error('BACKUP_ENCRYPTION_KEY debe contener 32 bytes en hexadecimal o base64.');
}

export function encryptBackup(input, output, key = encryptionKey()) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(fs.readFileSync(input)), cipher.final()]);
  fs.writeFileSync(output, Buffer.concat([MAGIC, iv, cipher.getAuthTag(), encrypted]), { mode: 0o600 });
  return output;
}

export async function encryptBackupStream(input, output, key = encryptionKey()) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const header = Buffer.concat([MAGIC, iv, Buffer.alloc(16)]);
  try {
    const out = fs.createWriteStream(output, { flags: 'w', mode: 0o600, highWaterMark: 64 * 1024 });
    out.write(header);
    await pipeline(fs.createReadStream(input, { highWaterMark: 64 * 1024 }), cipher, out);
    const handle = await fs.promises.open(output, 'r+');
    try { await handle.write(cipher.getAuthTag(), 0, 16, 20); } finally { await handle.close(); }
    await fs.promises.chmod(output, 0o600);
    return output;
  } catch (error) {
    await fs.promises.rm(output, { force: true }).catch(() => {});
    throw error;
  }
}

export function decryptBackup(input, output, key = encryptionKey()) {
  const data = fs.readFileSync(input);
  if (data.length < 36 || !data.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Formato de respaldo cifrado no válido.');
  const iv = data.subarray(8, 20);
  const tag = data.subarray(20, 36);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(data.subarray(36)), decipher.final()]);
    fs.writeFileSync(output, plain, { mode: 0o600 });
  } catch {
    throw new Error('El respaldo está corrupto o la clave de cifrado no coincide.');
  }
  return output;
}

export async function runRclone(args, executor) {
  const configuredTimeout = Number(process.env.BACKUP_RCLONE_TIMEOUT_MS);
  const timeout = Number.isInteger(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 900000;
  if (executor) {
    const result = await executor('rclone', args, { encoding: 'utf8', timeout });
    if (result.error?.code === 'ETIMEDOUT') throw new Error('rclone superó el tiempo límite.');
    if (result.error?.code === 'ENOENT') throw new Error('rclone no está instalado. Instálalo para usar respaldos externos.');
    if (result.status !== 0) throw new Error(`rclone falló: ${(result.stderr || result.error?.message || 'error desconocido').trim()}`);
    return result.stdout || '';
  }
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let overflow = false;
    let timedOut = false;
    let settled = false;
    const child = spawn('rclone', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeout);
    const capture = (target, chunk, assign) => {
      if (target.length < OUTPUT_LIMIT) assign(target + chunk.toString('utf8', 0, Math.max(0, OUTPUT_LIMIT - target.length)));
      if (target.length + chunk.length > OUTPUT_LIMIT) overflow = true;
    };
    child.stdout.on('data', (chunk) => capture(stdout, chunk, (value) => { stdout = value; }));
    child.stderr.on('data', (chunk) => capture(stderr, chunk, (value) => { stderr = value; }));
    child.once('error', (error) => {
      if (settled) return; settled = true; clearTimeout(timer);
      reject(new Error(error.code === 'ENOENT' ? 'rclone no está instalado. Instálalo para usar respaldos externos.' : error.message));
    });
    child.once('close', (code) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (timedOut) return reject(new Error('rclone superó el tiempo límite.'));
      if (code !== 0) return reject(new Error(`rclone falló: ${(stderr || 'error desconocido').trim()}`));
      resolve(overflow ? `${stdout}\n[salida truncada]` : stdout);
    });
  });
}

export async function shipBackup(file, { remote = process.env.BACKUP_RCLONE_REMOTE, executor } = {}) {
  if (!remote) return { skipped: true, message: 'BACKUP_RCLONE_REMOTE no está configurado.' };
  const encrypted = `${file}.enc`;
  await encryptBackupStream(file, encrypted);
  try {
    const remoteFile = `${remote.replace(/\/+$/, '')}/${path.basename(encrypted)}`;
    await runRclone(['copyto', encrypted, remoteFile], executor);
    const listing = await runRclone(['lsjson', remoteFile], executor);
    let remoteObjects;
    try { remoteObjects = JSON.parse(listing); } catch { throw new Error('La respuesta de verificación remota no es válida.'); }
    const remoteObject = Array.isArray(remoteObjects) ? remoteObjects.find((item) => item.Name === path.basename(encrypted) || item.Path === path.basename(encrypted)) : null;
    if (!remoteObject || Number(remoteObject.Size) !== fs.statSync(encrypted).size) throw new Error('El respaldo remoto no existe o su tamaño no coincide con el archivo cifrado.');
    const retention = Number(process.env.BACKUP_REMOTE_RETENTION_DAYS || 180);
    if (retention > 0) await runRclone(['delete', remote, '--min-age', `${retention}d`], executor);
    return { shipped: true, file: path.basename(encrypted) };
  } finally { await fs.promises.rm(encrypted, { force: true }); }
}
