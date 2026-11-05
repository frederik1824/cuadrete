import { publicRnc } from './routes/public-rnc.js';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import compression from 'compression';
import { fileURLToPath } from 'node:url';
import { all, db, tx, ensureDefaults } from './db.js';
import { ensureLedger, defaultsSeedData } from './ledger.js';
import { HttpError } from './lib.js';
import { auth, requireAuth } from './routes/auth.js';
import { catalog } from './routes/catalog.js';
import { importCenter } from './routes/import-center.js';
import { sales } from './routes/sales.js';
import { returns } from './routes/returns.js';
import { purchases } from './routes/purchases.js';
import { money } from './routes/money.js';
import { reports } from './routes/reports.js';
import { reportsExtra } from './routes/reports-extra.js';
import { openingBalances } from './routes/opening-balances.js';
import { projects } from './routes/projects.js';
import { apu } from './routes/apu.js';
import { hospitality } from './routes/hospitality.js';
import { requireModule } from './modules.js';
import { accounting } from './routes/accounting.js';
import { recurring, runDue } from './routes/recurring.js';
import { ecf } from './routes/ecf.js';
import { ecfWizard } from './routes/ecf-wizard.js';
import { ecfReceiver } from './routes/ecf-receiver.js';
import { pos } from './routes/pos.js';
import { posExtra } from './routes/pos-extra.js';
import { delivery, publicDocs, processReminders } from './routes/delivery.js';
import { inventoryAdjustments } from './routes/inventory-adjustments.js';
import { inventoryTransfers } from './routes/inventory-transfers.js';
import { paymentReports } from './routes/payment-reports.js';
import { commissions } from './routes/commissions.js';
import { loyalty } from './routes/loyalty.js';
import { serviceOrders, publicServiceTracking } from './routes/service-orders.js';
import { promotions } from './routes/promotions.js';
import { dgii } from './routes/dgii.js';
import { fixedAssets } from './routes/fixed-assets.js';
import { payroll } from './routes/payroll.js';
import { profiles } from './routes/profiles.js';
import { requirePermission } from './permissions.js';
import { backups, platformBackups } from './routes/backups.js';
import { BACKUP_DIR, startBackupScheduler } from './backup.js';
import { runMigrations } from './migrations.js';
import { ensureUniqueNumberingIndexes } from './numbering-guards.js';
import { setNumberingGuardsResult } from './alerts.js';
import { recordServerError, startAlertsScheduler } from './alerts.js';
import { recordSchedulerError } from './ops-state.js';
import { requireActiveSubscription, startUsageCycleScheduler, startSubscriptionNoticeScheduler, subscription } from './subscription.js';
import { platform, support } from './routes/platform.js';
import { platformAdmin } from './routes/platform-admin.js';
import { platformAnalytics } from './routes/platform-analytics.js';
import { platformRetention, publicRetention } from './routes/platform-retention.js';
import { platformResources } from './routes/platform-resources.js';
import { account, legalAccount, publicLegal, startPurgeScheduler } from './legal.js';
import { startAnalyticsScheduler } from './analytics/evaluate.js';
import { tours } from './routes/tours.js';
import { notifications } from './routes/notifications.js';
import { publicReviews, reviews, platformReviews } from './reviews.js';
import { startGuide } from './routes/start-guide.js';
import { assertProductionConfiguration, migrateSecrets } from './secrets.js';
import { metricsMiddleware, positiveInteger } from './metrics.js';
import { securityEvent } from './security-log.js';
import { defaultsFingerprint, runDefaultBootstrap } from './startup-defaults.js';
import { startWalMaintenance } from './wal-maintenance.js';
import { dbPath } from './db.js';
import { siteHosts } from './site-hosts.js';

assertProductionConfiguration();
runMigrations({ db, backupDir: BACKUP_DIR });
migrateSecrets(db);
const fingerprint = defaultsFingerprint({ ensureDefaults, ensureLedger, seedData: defaultsSeedData() });
runDefaultBootstrap({
  db,
  allCompanies: () => all('SELECT id FROM companies').map(({ id }) => id),
  ensureDefaults,
  ensureLedger,
  tx,
  fingerprint,
});
setNumberingGuardsResult(await ensureUniqueNumberingIndexes(db));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.use(metricsMiddleware);
const origins = String(process.env.ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
app.set('trust proxy', process.env.TRUST_PROXY === 'loopback' ? 'loopback' : /^\d+$/.test(process.env.TRUST_PROXY || '') ? Number(process.env.TRUST_PROXY) : false);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  const appOrigin = process.env.APP_URL ? new URL(process.env.APP_URL).origin : null;
  const connect = [...new Set(["'self'", appOrigin].filter(Boolean))].join(' ');
  res.setHeader('Content-Security-Policy', `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src ${connect}; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'`);
  if (process.env.NODE_ENV === 'production' && req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
app.use(siteHosts());
app.use(cors({ origin(origin, callback) {
  if (!origin || origins.includes(origin)) return callback(null, true);
  return callback(null, false);
} }));
// Límite de peticiones por IP (solo al API; los archivos estáticos no cuentan). Es amplio a propósito:
// una oficina completa puede salir por una sola IP y cada pantalla dispara varias consultas.
const requests = new Map();
// Elevar estos límites solo para entornos de prueba de carga.
const API_LIMIT_PER_MINUTE = positiveInteger(process.env.API_LIMIT_PER_MINUTE, 2400);
const AUTH_LIMIT_PER_MINUTE = positiveInteger(process.env.AUTH_LIMIT_PER_MINUTE, 60);
app.use('/api', (req, res, next) => {
  const now = Date.now();
  if (requests.size > 5000) for (const [k, v] of requests) if (now - v.start >= 60_000) requests.delete(k);
  // Cupo estricto solo para acciones sensibles de cuenta (POST /auth/*); /auth/me y /logout se consultan en cada pantalla.
  const sensitive = req.method === 'POST' && req.path.startsWith('/auth/');
  const key = `${sensitive ? 'auth' : 'api'}:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
  const max = key.startsWith('auth:') ? AUTH_LIMIT_PER_MINUTE : API_LIMIT_PER_MINUTE;
  const entry = requests.get(key);
  if (!entry || now - entry.start >= 60_000) requests.set(key, { start: now, count: 1 });
  else if (++entry.count > max) { if (entry.count === max + 1) securityEvent('limite_de_peticiones', { ip: req.ip, ruta: req.path.slice(0, 60), cupo: key.split(':')[0] }); return res.status(429).json({ error: 'Demasiadas solicitudes. Intenta de nuevo más tarde.' }); }
  next();
});
app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '2mb' }));
app.use((req, res, next) => {
  const reportJson = /^\/api\/public\/portal\/docs\/[\w-]{20,40}\/payment-report$/.test(req.path);
  const largeJson = /^\/api\/(?:items\/\d+\/image|catalog\/items\/(?:\d+)?|company\/logo|opening-balances\/batches\/\d+\/lines|import-center\/(?:preview|confirm))/.test(req.path);
  return express.json({ limit: reportJson ? '2.1mb' : largeJson ? '5mb' : '200kb' })(req, res, next);
});

// Compresión gzip de JSON, HTML y estáticos (paquete estándar `compression`; no toca PDF/imágenes ni respuestas < 1 KB).
// Se apaga con DISABLE_COMPRESSION=1 si el proxy (Caddy/nginx) ya comprime.
if (process.env.DISABLE_COMPRESSION !== '1') app.use(compression({ threshold: 1024 }));

app.get('/api/health', (_req, res) => {
  try {
    const readable = db.prepare('SELECT 1 AS ok').get()?.ok === 1;
    if (!readable) throw new Error('health probe failed');
    res.json({ ok: true, version: process.env.npm_package_version || '0.1.0', uptime: Math.floor(process.uptime()), db: 'ok' });
  } catch {
    res.status(503).json({ ok: false, version: process.env.npm_package_version || '0.1.0', uptime: Math.floor(process.uptime()), db: 'error' });
  }
});
app.use('/api/auth', auth);
app.use('/api/public/ecf/:rnc', ecfReceiver);
app.use('/api/public', publicRnc);
app.use('/api/public', publicDocs);
app.use('/api/public', publicLegal);
app.use('/api/public', publicReviews);
app.use('/api/public', publicRetention);
app.use('/api/public/service-tracking', publicServiceTracking);
app.get('/api/public/plans', (_req, res) => {
  res.json(all(`SELECT code, name, max_invoices, max_amount, price_usd, max_users, sort_order
    FROM plans WHERE active = 1 ORDER BY sort_order, id`));
});
app.use('/api', requireAuth);
app.use('/api/reviews', reviews);
app.use('/api', requirePermission);
app.use('/api', requireActiveSubscription);
app.use('/api/tours', tours);
app.use('/api/notifications', notifications);
app.use('/api/start-guide', startGuide);
app.use('/api/subscription', subscription);
app.use('/api/platform', platform);
app.use('/api/platform/analytics/resources', platformResources);
app.use('/api/platform/analytics', platformAnalytics);
app.use('/api/platform/retention', platformRetention);
app.use('/api/platform', platformAdmin);
app.use('/api/platform', platformReviews);
app.use('/api', legalAccount);
app.use('/api', account);
app.use('/api/platform/backups', platformBackups);
app.use('/api/support', support);
app.use('/api/backups', backups);
app.use('/api/profiles', profiles);
app.use('/api/pos', pos);
app.use('/api/pos', posExtra);
app.use('/api/inventory-adjustments', inventoryAdjustments);
app.use('/api/inventory-transfers', inventoryTransfers);
app.use('/api/payment-reports', paymentReports);
app.use('/api', commissions);
app.use('/api/loyalty', loyalty);
app.use('/api/service-orders', serviceOrders);
app.use('/api/promotions', promotions);
app.use('/api/dgii', dgii);
app.use('/api/fixed-assets', fixedAssets);
app.use('/api/payroll', payroll);
app.use('/api', delivery);
app.use('/api', catalog);
app.use('/api', importCenter);
app.use('/api/sales', sales);
app.use('/api/returns', returns);
app.use('/api/purchases', purchases);
app.use('/api', money);
app.use('/api/reports', reports);
app.use('/api/reports', reportsExtra);
app.use('/api/accounting', accounting);
app.use('/api/opening-balances', openingBalances);
app.use('/api/projects', requireModule('projects'), projects);
app.use('/api/apu', requireModule('apu'), apu);
app.use('/api/hospitality', requireModule('hospitality_restaurant', 'hospitality_bar'), hospitality);
app.use('/api/recurring', recurring);
app.use('/api/ecf/wizard', ecfWizard);
app.use('/api/ecf', ecf);

app.use('/api', (_req, _res, next) => {
  const e = new Error('Ruta no encontrada.');
  e.status = 404;
  next(e);
});

app.get(/^\/ig(?:\/([^/]*))?\/?$/, (req, res) => {
  const contenido = String(req.params[0] || '').toLowerCase();
  const utmContent = /^[a-z0-9-]{1,40}$/.test(contenido) ? contenido : 'bio';
  res.setHeader('Cache-Control', 'no-store');
  res.redirect(302, `/?utm_source=instagram&utm_medium=social&utm_campaign=perfil&utm_content=${utmContent}`);
});

// En producción servimos el frontend compilado
const dist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { setHeaders(res, filePath) {
    if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else if (path.basename(filePath) === 'index.html') res.setHeader('Cache-Control', 'no-cache');
  } }));
  app.get(/^(?!\/api).*/, (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile('index.html', { root: dist }); });
}

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) { console.error(err); recordServerError(status); }
  // Los HttpError se construyen con un mensaje pensado para la persona usuaria (incluidos 502/503); los errores
  // inesperados (TypeError, fallos de base de datos, etc.) nunca exponen su mensaje.
  const exposable = err instanceof HttpError || status < 500;
  // Errores del analizador de cuerpos (JSON roto, cuerpo demasiado grande): mensaje propio, sin detalles internos del analizador.
  const parserMessage = err.type === 'entity.parse.failed' ? 'El cuerpo de la solicitud no es un JSON válido.'
    : err.type === 'entity.too.large' ? 'La solicitud es demasiado grande.' : null;
  res.status(status).json({ error: parserMessage || (exposable ? err.message : 'Error interno del servidor.'), ...(exposable && err.code ? { code: err.code } : {}), ...(exposable && err.details ? err.details : {}) });
});

export { app };
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startBackupScheduler();
  startWalMaintenance({ db, walPath: `${dbPath}-wal` });
  startAlertsScheduler();
  startUsageCycleScheduler();
  startSubscriptionNoticeScheduler();
  startPurgeScheduler();
  startAnalyticsScheduler();
  const PORT = process.env.PORT || 4000;
  const server = app.listen(PORT, () => console.log(`Devs_ERP API escuchando en http://localhost:${PORT}`));
  let shuttingDown = false;
  process.on('SIGTERM', () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const timeout = setTimeout(() => { db.close(); process.exit(1); }, 10000);
    timeout.unref();
    server.close(() => { clearTimeout(timeout); db.exec('PRAGMA optimize'); db.close(); process.exit(0); });
  });
}

// Facturas y pagos recurrentes: al iniciar y cada hora
if (isMain) {
  const tick = () => { try { const n = runDue(); if (n) console.log(`Recurrentes: ${n} documento(s) generado(s)`); } catch (e) { recordSchedulerError(); console.error(e); } };
  const initialTick = setTimeout(tick, 5000);
  initialTick.unref();
  setInterval(tick, 60 * 60 * 1000).unref();

  const reminderTick = async () => {
    const companies = all(`SELECT id FROM companies WHERE COALESCE(json_extract(mail_settings, '$.reminders_enabled'), 0)=1`);
    for (const company of companies) {
      try {
        const result = await processReminders(company.id);
        if (result.sent) console.log(`Recordatorios de pago: ${result.sent} correo(s) enviado(s) para empresa ${company.id}`);
      } catch (e) {
        recordSchedulerError();
        console.error(`Error al procesar recordatorios de pago para empresa ${company.id}:`, e);
      }
    }
  };
  const reminderStart = setTimeout(() => {
    reminderTick().catch((e) => { recordSchedulerError(); console.error('Error al iniciar recordatorios de pago:', e); });
    setInterval(() => reminderTick().catch((e) => { recordSchedulerError(); console.error('Error en recordatorios de pago:', e); }), 60 * 60 * 1000).unref();
  }, 60 * 1000);
  reminderStart.unref();
}
