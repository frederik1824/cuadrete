import path from 'node:path';

export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1))];
}
export function histogram(values, bounds = [10, 25, 50, 100, 250, 500, 1000, 5000]) {
  return [...bounds, Infinity].map((upper, i) => ({ upper: Number.isFinite(upper) ? upper : 'Infinity', count: values.filter(v => v <= upper && (i === 0 || v > bounds[i - 1])).length }));
}
export function stats(rows, seconds) {
  const ms = rows.map(r => r.ms), codes = {};
  for (const r of rows) codes[r.status] = (codes[r.status] || 0) + 1;
  return { requests: rows.length, rps: rows.length / seconds, p50: percentile(ms, 50), p95: percentile(ms, 95), p99: percentile(ms, 99), max: ms.length ? ms.reduce((max, value) => Math.max(max, value), 0) : null, codes, histogram: histogram(ms), serverErrors: rows.filter(r => r.status >= 500).length, locked: rows.filter(r => r.locked).length };
}
export function guardHost(base) {
  const u = new URL(base);
  if (!['http:', 'https:'].includes(u.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('Solo se admite un origen HTTP local (127.0.0.1, localhost o [::1]).');
  return u.origin;
}
// El llamador proporciona existencia y ruta física: la decisión es pura y comprobable.
export function guardDatabase(filename, { exists = false, physicalPath = filename } = {}) {
  const resolved = path.resolve(filename);
  for (const candidate of [resolved, path.resolve(physicalPath)]) {
    if (['devs_erp.db', 'cuadrate.db'].includes(path.basename(candidate).toLowerCase()) || candidate === '/data' || candidate.startsWith('/data/') || !candidate.endsWith('.db')) throw new Error('Ruta de base no permitida.');
  }
  if (exists) throw new Error('La base ya existe.');
  return resolved;
}
export function args(argv = process.argv.slice(2)) {
  const result = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || !argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('Argumentos: --nombre valor');
    result[argv[i].slice(2)] = argv[i + 1];
  }
  return result;
}
export function positive(value, name) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`${name} debe ser entero positivo`);
  return n;
}
export function summary(results) {
  const lines = ['# Resumen de carga', '', '| Escenario | Usuarios | Grupo/ruta | Peticiones | pet/s | p50 | p95 | p99 | máx ms | HTTP | 5xx | locked |', '|---|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|'];
  for (const result of results) for (const step of result.steps) for (const [route, s] of Object.entries({ ...step.routes, HEALTH: step.health, INOCENTE: step.innocent })) {
    lines.push(`| ${result.scenario} | ${step.concurrency} | ${route} | ${s.requests} | ${s.rps.toFixed(2)} | ${s.p50 ?? '—'} | ${s.p95 ?? '—'} | ${s.p99 ?? '—'} | ${s.max ?? '—'} | ${JSON.stringify(s.codes)} | ${s.serverErrors} | ${s.locked} |`);
  }
  return lines.join('\n') + '\n';
}
