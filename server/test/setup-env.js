import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.env.DB_PATH === undefined || process.env.BACKUP_DIR === undefined) {
  const tempDir = path.join(os.tmpdir(), `cuadrate-test-${process.pid}`);
  fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
  if (process.env.DB_PATH === undefined) process.env.DB_PATH = path.join(tempDir, 'default.db');
  if (process.env.BACKUP_DIR === undefined) process.env.BACKUP_DIR = path.join(tempDir, 'backups');
  process.once('exit', () => {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* limpieza temporal best effort */ }
  });
}
