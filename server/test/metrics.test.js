import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-metrics-'));
process.env.DB_PATH = path.join(dir, 'metrics.db');
process.env.SLOW_QUERY_MS = '1';
process.env.API_LIMIT_PER_MINUTE = '3';
process.env.AUTH_LIMIT_PER_MINUTE = '2';
process.env.PLATFORM_ADMIN_EMAILS = '';
const { app } = await import('../src/index.js');
const { all, get, run, insert } = await import('../src/db.js');
const { hashToken, newToken } = await import('../src/lib.js');
const { getMetrics, positiveInteger } = await import('../src/metrics.js');

let requestIp = 1;
function request(method, url, token, remoteAddress = `127.0.0.${requestIp++}`) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    Object.assign(req, { method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, socket: { remoteAddress }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, listeners: {}, once(event, fn) { this.listeners[event] = fn; }, setHeader(n, v) { this.headers[n] = v; }, getHeader(n) { return this.headers[n]; }, removeHeader(n) { delete this.headers[n]; }, writeHead(s) { this.statusCode = s; }, write() {}, end(chunk) { this.listeners.finish?.(); let data; try { data = JSON.parse(String(chunk)); } catch { data = null; } resolve({ status: this.statusCode, data }); } });
    app.handle(req, res, reject);
  });
}

test('métricas protegidas, agregadas y acotadas', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const company = insert('companies', { name: 'Empresa métrica' });
  const user = insert('users', { company_id: company, name: 'Admin', email: 'metric-admin@example.test', password_hash: 'x', role: 'admin', active: 1, email_verified_at: new Date().toISOString() });
  const token = newToken();
  insert('sessions', { token: hashToken(token), token_hash: hashToken(token), user_id: user, expires_at: new Date(Date.now() + 3600000).toISOString(), mfa_verified_at: new Date().toISOString() });
  assert.equal((await request('GET', '/api/platform/metrics')).status, 401);
  assert.equal((await request('GET', '/api/platform/metrics', token)).status, 403);
  process.env.PLATFORM_ADMIN_EMAILS = 'metric-admin@example.test';
  assert.equal((await request('GET', '/api/platform/metrics', token)).status, 200);
  const result = await request('GET', '/api/platform/metrics', token);
  assert.equal(result.status, 200);
  assert.equal(typeof result.data.uptime_seconds, 'number');
  assert.equal(typeof result.data.memory.rss, 'number');
  assert.ok(result.data.routes);
  assert.deepEqual(result.data.sqlite && {
    journal_mode: result.data.sqlite.journal_mode,
    synchronous: result.data.sqlite.synchronous,
    busy_timeout: result.data.sqlite.busy_timeout,
    wal_autocheckpoint: result.data.sqlite.wal_autocheckpoint,
    journal_size_limit: result.data.sqlite.journal_size_limit,
    cache_size: result.data.sqlite.cache_size,
  }, { journal_mode: 'wal', synchronous: 2, busy_timeout: 5000, wal_autocheckpoint: 1000, journal_size_limit: 64 * 1024 * 1024, cache_size: -20000 });
  assert.equal(typeof result.data.sqlite.wal_size_bytes, 'number');
  assert.equal(typeof result.data.sqlite.database_size_bytes, 'number');
  assert.equal(result.data.sqlite.last_maintenance, null);
  assert.ok(getMetrics().status_counts['2xx'] >= 1);

  await request('GET', '/api/sales/invoice/123', token);
  await request('GET', '/api/contacts/456', token);
  await request('GET', '/api/no-such-path/987654321', token);
  const keys = Object.keys(getMetrics().routes);
  assert.ok(keys.some((key) => key.includes('/api/sales/:type/:id')), keys.join('\n'));
  assert.ok(keys.some((key) => key.includes('/api/contacts/:id')), keys.join('\n'));
  assert.ok(keys.some((key) => key.includes('(sin ruta)')), keys.join('\n'));
  assert.doesNotMatch(keys.join(' '), /123|456|987654321|metric-admin/);
  const salesMetrics = Object.entries(getMetrics().routes).find(([key]) => key.includes('/api/sales/:type/:id'))?.[1];
  assert.ok(salesMetrics);
  assert.equal(salesMetrics.histogram.reduce((sum, n) => sum + n, 0), salesMetrics.count);
  assert.match(salesMetrics.p95_ms, /^(<=|>)/);

  get('WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<200000) SELECT ? AS value, sum(x) AS total FROM c', 'private-marker@example.test');
  const metrics = getMetrics();
  assert.ok(metrics.slow_queries.length > 0);
  assert.ok(metrics.slow_queries.every((item) => !JSON.stringify(item).includes('private-marker@example.test')));
  assert.ok(metrics.slow_queries.every((item) => item.sql.length <= 160));
  assert.ok(getMetrics().status_counts['4xx'] >= 2, 'incluye 401 y 404');

  const apiIp = '198.51.100.10';
  assert.equal((await request('GET', '/api/health', undefined, apiIp)).status, 200);
  assert.equal((await request('GET', '/api/health', undefined, apiIp)).status, 200);
  assert.equal((await request('GET', '/api/health', undefined, apiIp)).status, 200);
  assert.equal((await request('GET', '/api/health', undefined, apiIp)).status, 429);
  const authIp = '198.51.100.11';
  await request('POST', '/api/auth/login', undefined, authIp);
  await request('POST', '/api/auth/login', undefined, authIp);
  assert.equal((await request('POST', '/api/auth/login', undefined, authIp)).status, 429);
});

test('valores de límite no válidos vuelven al valor predeterminado', () => {
  for (const value of ['abc', '0', '-5', '']) assert.equal(positiveInteger(value, 2400), 2400);
  assert.equal(positiveInteger('17', 2400), 17);
  assert.equal(positiveInteger(undefined, 60), 60);
});
