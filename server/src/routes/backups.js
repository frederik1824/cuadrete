import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { requirePlatformAdmin } from './auth.js';
import { audit } from './auth.js';
import { notifyPlatformAdmins } from '../mailer.js';
import { h } from '../lib.js';
import { BACKUP_DIR, backupDirectoryConfigured, createBackup, listBackups } from '../backup.js';

export const backups = Router();
export const platformBackups = Router();
// Los respaldos contienen TODAS las empresas: solo el superadministrador con 2FA. Sin lista de superadministradores
// configurada nadie entra (falla cerrado); ya no existe un modo de desarrollo abierto a los administradores de empresa.
// `/api/backups` se conserva solo por compatibilidad y comparte guardia, auditoría y manejadores con `/api/platform/backups`.
backups.use(requirePlatformAdmin);
platformBackups.use(requirePlatformAdmin);

function listResponse(req, res) {
  const rows = listBackups();
  const latest = rows.find((row) => row.status === 'ok');
  const last_ok_at = latest?.created_at || null;
  const next_due_at = last_ok_at ? new Date(Date.parse(last_ok_at) + 24 * 60 * 60 * 1000).toISOString() : new Date().toISOString();
  audit(req, 'platform.backup.listed', null, { count: rows.length });
  res.json({ dir_configured: backupDirectoryConfigured(), last_ok_at, next_due_at, backups: rows });
}

const createResponse = h(async (req, res) => {
  const record = await createBackup({ kind: 'manual' });
  if (record.status !== 'ok') return res.status(500).json({ error: record.detail || 'No se pudo crear el respaldo.', backup: record });
  audit(req, 'platform.backup.created', null, { file: record.file, size_bytes: record.size_bytes });
  notifyPlatformAdmins('creación de respaldo', req);
  res.status(201).json(record);
});

function downloadResponse(req, res) {
  const { file } = req.params;
  if (!/^devs_erp-\d{8}-\d{6}\.db$/.test(file)) return res.status(404).json({ error: 'Respaldo no encontrado.' });
  const backup = listBackups().find((row) => row.file === file && row.status === 'ok');
  const fullPath = path.join(BACKUP_DIR, file);
  if (!backup || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return res.status(404).json({ error: 'Respaldo no encontrado.' });
  audit(req, 'platform.backup.downloaded', null, { file, size_bytes: backup.size_bytes });
  notifyPlatformAdmins('descarga de respaldo', req);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
  const stream = fs.createReadStream(fullPath);
  stream.on('error', (error) => {
    console.error('Error al descargar respaldo:', error);
    if (!res.headersSent) res.status(500).end();
    else res.destroy(error);
  });
  stream.pipe(res);
}

for (const router of [backups, platformBackups]) {
  router.get('/', listResponse);
  router.post('/', createResponse);
  router.get('/:file/download', downloadResponse);
}
