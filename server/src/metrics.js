import fs from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500];
const MAX_ROUTE_KEYS = 500;
const SLOW_QUERY_CAPACITY = 100;
const ROUTE_PREFIX_SEGMENTS = new Set('api auth public ecf sales returns purchases money reports accounting recurring pos inventory-adjustments dgii fixed-assets profiles tours notifications subscription platform backups support legal reviews delivery catalog import-center'.split(' '));
const routes = new Map();
const statusCounts = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
const slowQueries = new Array(SLOW_QUERY_CAPACITY);
let slowQueryCount = 0;
let slowQueryIndex = 0;
const loopDelay = monitorEventLoopDelay({ resolution: 10 });
loopDelay.enable();

export function positiveInteger(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

export const SLOW_QUERY_MS = positiveInteger(process.env.SLOW_QUERY_MS, 50);

export function normalizeSql(sql) {
  return String(sql)
    .replace(/'(?:''|[^'])*'/g, '?')
    .replace(/\b\d+(?:\.\d+)?\b/g, '?')
    .replace(/\s+/g, ' ').trim().slice(0, 160);
}

export function recordSlowQuery(helper, sql, durationMs) {
  if (!(durationMs > SLOW_QUERY_MS)) return;
  slowQueries[slowQueryIndex] = { at: new Date().toISOString(), duration_ms: durationMs, helper, sql: normalizeSql(sql) };
  slowQueryIndex = (slowQueryIndex + 1) % SLOW_QUERY_CAPACITY;
  slowQueryCount = Math.min(slowQueryCount + 1, SLOW_QUERY_CAPACITY);
}

function percentile(histogram, count, fraction) {
  const target = Math.max(1, Math.ceil(count * fraction));
  let seen = 0;
  for (let i = 0; i < histogram.length; i++) {
    seen += histogram[i];
    if (seen >= target) return i < BUCKETS.length ? `<=${BUCKETS[i]}` : '>2500';
  }
  return null;
}

function routeTemplate(req) {
  if (!req.route) return req.path === '/' ? '(estático)' : '(sin ruta)';
  let base = req.baseUrl || '';
  const route = typeof req.route.path === 'string' ? req.route.path : '(ruta)';
  // Express restaura baseUrl antes de emitir finish. Reconstruye solo el prefijo
  // literal de montaje, omitiendo cualquier segmento que parezca un identificador.
  if (!base && route !== '(ruta)') {
    const pathname = String(req.originalUrl || '').split('?')[0].split('/').filter(Boolean);
    const routeParts = route.split('/').filter(Boolean);
    const prefixParts = pathname.slice(0, Math.max(0, pathname.length - routeParts.length));
    base = prefixParts.map((part) => ROUTE_PREFIX_SEGMENTS.has(part) ? part : ':param').join('/');
    if (base) base = `/${base}`;
  }
  return `${base}${route}` || '(sin ruta)';
}

export function metricsMiddleware(req, res, next) {
  const started = process.hrtime.bigint();
  res.once('finish', () => {
    const duration = Number(process.hrtime.bigint() - started) / 1e6;
    const statusClass = `${Math.floor(res.statusCode / 100)}xx`;
    if (statusCounts[statusClass] !== undefined) statusCounts[statusClass]++;
    const key = `${req.method} ${routeTemplate(req)} ${statusClass}`;
    let entry = routes.get(key);
    if (!entry && routes.size >= MAX_ROUTE_KEYS) return;
    if (!entry) {
      entry = { count: 0, sum_ms: 0, max_ms: 0, histogram: Array(BUCKETS.length + 1).fill(0) };
      routes.set(key, entry);
    }
    entry.count++;
    entry.sum_ms += duration;
    entry.max_ms = Math.max(entry.max_ms, duration);
    const bucket = BUCKETS.findIndex((limit) => duration <= limit);
    entry.histogram[bucket < 0 ? BUCKETS.length : bucket]++;
  });
  next();
}

export function getMetrics({ walPath, db, dbPath, lastWalMaintenance = null, reset = false } = {}) {
  const delay = loopDelay.percentile(50) === 0 ? null : {
    min_ms: loopDelay.min / 1e6, mean_ms: loopDelay.mean / 1e6,
    p50_ms: loopDelay.percentile(50) / 1e6, p99_ms: loopDelay.percentile(99) / 1e6,
    max_ms: loopDelay.max / 1e6,
  };
  const queries = Array.from({ length: slowQueryCount }, (_, i) => slowQueries[(slowQueryIndex - slowQueryCount + i + SLOW_QUERY_CAPACITY) % SLOW_QUERY_CAPACITY]);
  const result = {
    uptime_seconds: process.uptime(), memory: { rss: process.memoryUsage().rss, heapUsed: process.memoryUsage().heapUsed },
    wal_size_bytes: walPath ? (() => { try { return fs.statSync(walPath).size; } catch { return null; } })() : null,
    status_counts: { ...statusCounts }, event_loop_delay: delay,
    routes: Object.fromEntries([...routes].map(([key, value]) => [key, { ...value, histogram_bounds_ms: [...BUCKETS, null], p50_ms: percentile(value.histogram, value.count, .5), p95_ms: percentile(value.histogram, value.count, .95), p99_ms: percentile(value.histogram, value.count, .99) }])),
    slow_queries: queries,
  };
  if (db && dbPath) {
    const pragma = (name) => { const row = db.prepare(`PRAGMA ${name}`).get(); return row?.[name] ?? (row ? Object.values(row)[0] : null); };
    const size = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };
    result.sqlite = {
      journal_mode: pragma('journal_mode'), synchronous: pragma('synchronous'), busy_timeout: pragma('busy_timeout'),
      wal_autocheckpoint: pragma('wal_autocheckpoint'), journal_size_limit: pragma('journal_size_limit'), cache_size: pragma('cache_size'),
      wal_size_bytes: size(`${dbPath}-wal`), database_size_bytes: size(dbPath), last_maintenance: lastWalMaintenance,
    };
  }
  if (reset) loopDelay.reset();
  return result;
}
