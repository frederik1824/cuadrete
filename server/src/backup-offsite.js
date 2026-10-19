import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const MAGIC = Buffer.from('DEVSERP1');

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

export function runRclone(args, executor = spawnSync) {
  const result = executor('rclone', args, { encoding: 'utf8' });
  if (result.error?.code === 'ENOENT') throw new Error('rclone no está instalado. Instálalo para usar respaldos externos.');
  if (result.status !== 0) throw new Error(`rclone falló: ${(result.stderr || result.error?.message || 'error desconocido').trim()}`);
  return result.stdout || '';
}

export function shipBackup(file, { remote = process.env.BACKUP_RCLONE_REMOTE, executor } = {}) {
  if (!remote) return { skipped: true, message: 'BACKUP_RCLONE_REMOTE no está configurado.' };
  const encrypted = `${file}.enc`;
  encryptBackup(file, encrypted);
  try {
    const remoteFile = `${remote.replace(/\/+$/, '')}/${path.basename(encrypted)}`;
    runRclone(['copyto', encrypted, remoteFile], executor);
    const listing = runRclone(['lsjson', remoteFile], executor);
    let remoteObjects;
    try { remoteObjects = JSON.parse(listing); } catch { throw new Error('La respuesta de verificación remota no es válida.'); }
    const remoteObject = Array.isArray(remoteObjects)
      ? remoteObjects.find((item) => item.Name === path.basename(encrypted) || item.Path === path.basename(encrypted))
      : null;
    if (!remoteObject || Number(remoteObject.Size) !== fs.statSync(encrypted).size)
      throw new Error('El respaldo remoto no existe o su tamaño no coincide con el archivo cifrado.');
    const retention = Number(process.env.BACKUP_REMOTE_RETENTION_DAYS || 180);
    if (retention > 0) runRclone(['delete', remote, '--min-age', `${retention}d`], executor);
    return { shipped: true, file: path.basename(encrypted) };
  } finally {
    fs.rmSync(encrypted, { force: true });
  }
}
