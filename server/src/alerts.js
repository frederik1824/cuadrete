import fs from 'node:fs';
import { recentOperationalErrors } from './ops-state.js';
import { sendPlatformMail } from './mailer.js';
import { EXTERNAL_OK, listBackups } from './backup.js';
import { db } from './db.js';
import { verifyAuditChain } from './audit-log.js';

const lastSent = new Map();
const errors = [];
const WINDOW = 15 * 60 * 1000;
const THROTTLE = 60 * 60 * 1000;
let numberingGuardsResult = { created: [], skipped: [], existing: [] };
let auditChain = null;
let lastAuditCheck = 0;
const AUDIT_CHECK_INTERVAL = 24 * 60 * 60 * 1000;

export function setNumberingGuardsResult(result) { numberingGuardsResult = result; }

export function recordServerError(status = 500) {
  if (status >= 500) errors.push({ at: Date.now(), status });
  if (errors.length > 5000) errors.splice(0, errors.length - 2500);
}

async function notify(key, subject, text, now) {
  const recipient = process.env.PLATFORM_ALERT_EMAIL;
  if (!recipient || now - (lastSent.get(key) || 0) < THROTTLE) return false;
  lastSent.set(key, now);
  try { await sendPlatformMail({ to: recipient, subject, text }); }
  catch (error) { console.error('No se pudo enviar una alerta operativa:', error.message); }
  return true;
}

export async function checkAlerts({ now = Date.now(), backups = null, diskPath = process.env.DB_PATH || '.', send = notify } = {}) {
  const problems = [];
  if (now - lastAuditCheck >= AUDIT_CHECK_INTERVAL) {
    try {
      const result = verifyAuditChain();
      auditChain = { checked_at: new Date(now).toISOString(), ok: result.ok, rows: result.rows, broken_count: result.broken.length };
      lastAuditCheck = now;
    } catch (error) { console.error('No se pudo verificar audit_log:', error.message); }
  }
  if (auditChain && !auditChain.ok) problems.push(['audit-chain-broken', 'Cadena de auditoría alterada', `${auditChain.broken_count} ruptura(s) detectadas en ${auditChain.rows} registro(s).`]);
  if (!backups) {
    try { backups = listBackups(); } catch { backups = []; }
  }
  const latest = backups.find((item) => item.status === 'ok' && item.created_at);
  if (!latest || now - Date.parse(latest.created_at) > 26 * 60 * 60 * 1000) problems.push(['backup-stale', 'Respaldo atrasado', 'No hay un respaldo correcto en las últimas 26 horas.']);
  if (process.env.BACKUP_RCLONE_REMOTE && !backups.some((item) => item.status === 'ok' && item.detail === EXTERNAL_OK && item.created_at && now - Date.parse(item.created_at) <= 26 * 60 * 60 * 1000))
    problems.push(['backup-offsite', 'Respaldo externo pendiente', 'No hay un respaldo enviado al almacén externo en las últimas 26 horas.']);
  // Solo alerta si el fallo es posterior al último respaldo correcto (un error antiguo ya superado no debe avisar para siempre).
  const lastError = backups.filter((item) => item.status === 'error' && item.created_at).map((item) => Date.parse(item.created_at)).sort((a, b) => a - b).pop();
  if (lastError && (!latest || lastError > Date.parse(latest.created_at))) problems.push(['backup-failed', 'Falló un respaldo', 'El último intento de respaldo falló y no hay uno correcto posterior.']);
  const failed = errors.filter((item) => now - item.at < WINDOW);
  if (recentOperationalErrors(now).length) problems.push(['scheduler-error', 'Error del programador', 'El programador registró un error.']);
  if (failed.length >= 10) problems.push(['http-5xx', 'Tasa alta de errores 5xx', `${failed.length} errores 5xx en los últimos 15 minutos.`]);
  try {
    const stat = fs.statfsSync(diskPath);
    const free = stat.bavail / stat.blocks;
    if (free < Number(process.env.ALERT_DISK_FREE_PERCENT || 0.1)) problems.push(['disk-low', 'Poco espacio en disco', `Espacio libre inferior al umbral configurado (${Math.round(free * 100)}%).`]);
  } catch (error) {
    if (error.code !== 'ENOENT') problems.push(['disk-low', 'No se pudo revisar el disco', 'La comprobación de espacio en disco falló.']);
  }
  try { db.prepare('SELECT 1').get(); }
  catch { problems.push(['db-unavailable', 'Base de datos inaccesible', 'La comprobación de lectura de la base de datos falló.']); }
  const reported = [];
  for (const problem of problems) if (await send(...problem, now)) reported.push(problem[0]);
  return { problems: problems.map(([key]) => key), sent: reported };
}

export async function checkAuditChain({ now = Date.now(), verify = verifyAuditChain, send = notify } = {}) {
  const result = verify();
  auditChain = { checked_at: new Date(now).toISOString(), ok: result.ok, rows: result.rows, broken_count: result.broken.length };
  lastAuditCheck = now;
  if (!result.ok) await send('audit-chain-broken', 'Cadena de auditoría alterada', `${result.broken.length} ruptura(s) detectadas en ${result.rows} registro(s).`, now);
  return auditChain;
}

export function startAlertsScheduler({ check = checkAlerts, intervalMs = 5 * 60 * 1000, auditCheck = checkAuditChain, auditCheckDelayMs = 60 * 1000 } = {}) {
  const timer = setInterval(() => check().catch((error) => console.error('Error del programador de alertas:', error)), intervalMs);
  timer.unref();
  const auditTimer = setTimeout(() => auditCheck().catch((error) => console.error('No se pudo verificar audit_log:', error.message)), auditCheckDelayMs);
  auditTimer.unref();
  if (process.env.HEARTBEAT_URL) {
    const heartbeat = setInterval(async () => {
      try { await fetch(process.env.HEARTBEAT_URL, { method: 'GET', signal: AbortSignal.timeout(5000) }); }
      catch (error) { console.error('No se pudo enviar el latido externo:', error.message); }
    }, 5 * 60 * 1000);
    heartbeat.unref();
  }
  return timer;
}

export function platformHealth() {
  const latest = listBackups().find((item) => item.status === 'ok') || null;
  return { latest_backup_at: latest?.created_at || null, backup_status: latest ? 'ok' : 'missing', recent_errors: [...errors.slice(-10), ...recentOperationalErrors()].slice(-10), version: process.env.npm_package_version || '0.1.0', schema_version: Number(db.prepare('PRAGMA user_version').get().user_version), numbering_guards: numberingGuardsResult, audit_chain: auditChain };
}

export function resetAlertsForTests() { lastSent.clear(); errors.length = 0; auditChain = null; lastAuditCheck = 0; }
