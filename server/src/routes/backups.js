import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { requireAdmin } from './auth.js';
import { requirePlatformAdmin } from './auth.js';
import { audit } from './auth.js';
import { h } from '../lib.js';
import { BACKUP_DIR, backupDirectoryConfigured, createBackup, listBackups } from '../backup.js';

export const backups = Router();
export const platformBackups = Router();
backups.use(requireAdmin);
// Los respaldos contienen todas las empresas. En VPS se limita el acceso a una lista
// explícita; sin configurar la variable se conserva el comportamiento de desarrollo.
backups.use((req, res, next) => {
  const configured = String(process.env.PLATFORM_ADMIN_EMAILS || '').trim();
  if (!configured) return next();
  const allowed = configured.split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
  if (allowed.includes(String(req.user?.email || '').toLowerCase())) return next();
  res.status(403).json({ error: 'Solo el administrador de plataforma puede acceder a los respaldos.' });
});

backups.get('/', (_req, res) => {
  const rows = listBackups();
  const latest = rows.find((row) => row.status === 'ok');
  const last_ok_at = latest?.created_at || null;
  const next_due_at = last_ok_at
    ? new Date(Date.parse(last_ok_at) + 24 * 60 * 60 * 1000).toISOString()
    : new Date().toISOString();
  res.json({ dir_configured: backupDirectoryConfigured(), last_ok_at, next_due_at, backups: rows });
});

backups.post('/', h(async (_req, res) => {
  const record = await createBackup({ kind: 'manual' });
  if (record.status !== 'ok') return res.status(500).json({ error: record.detail || 'No se pudo crear el respaldo.', backup: record });
  res.status(201).json(record);
}));

backups.get('/:file/download', (req, res) => {
  const { file } = req.params;
  if (!/^devs_erp-\d{8}-\d{6}\.db$/.test(file)) return res.status(404).json({ error: 'Respaldo no encontrado.' });
  const backup = listBackups().find((row) => row.file === file && row.status === 'ok');
  const fullPath = path.join(BACKUP_DIR, file);
  if (!backup || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return res.status(404).json({ error: 'Respaldo no encontrado.' });
  }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
  const stream = fs.createReadStream(fullPath);
  stream.on('error', (error) => {
    console.error('Error al descargar respaldo:', error);
    if (!res.headersSent) res.status(500).end();
    else res.destroy(error);
  });
  stream.pipe(res);
});

function listResponse(_req, res) {
  const rows = listBackups();
  const latest = rows.find((row) => row.status === 'ok');
  const last_ok_at = latest?.created_at || null;
  const next_due_at = last_ok_at ? new Date(Date.parse(last_ok_at) + 86400000).toISOString() : new Date().toISOString();
  res.json({ dir_configured: backupDirectoryConfigured(), last_ok_at, next_due_at, backups: rows });
}
function downloadResponse(req, res) {
  const { file } = req.params;
  if (!/^devs_erp-\d{8}-\d{6}\.db$/.test(file)) return res.status(404).json({ error: 'Respaldo no encontrado.' });
  const backup = listBackups().find((row) => row.file === file && row.status === 'ok');
  const fullPath = path.join(BACKUP_DIR, file);
  if (!backup || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return res.status(404).json({ error: 'Respaldo no encontrado.' });
  res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
  fs.createReadStream(fullPath).pipe(res);
}
platformBackups.use(requirePlatformAdmin);
platformBackups.get('/', listResponse);
platformBackups.post('/', h(async (req, res) => { const record = await createBackup({ kind: 'manual' }); if (record.status !== 'ok') return res.status(500).json({ error: record.detail || 'No se pudo crear el respaldo.', backup: record }); audit(req, 'platform.backup.created', null, { file: record.file, size_bytes: record.size_bytes }); res.status(201).json(record); }));
platformBackups.get('/:file/download', downloadResponse);
