import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
const ROOT = process.argv[2];
const COMPANIES = Number(process.argv[3] || 20), PER = Number(process.argv[4] || 250);
const dir = mkdtempSync(path.join(tmpdir(), 'perf-exp-'));
process.env.DB_PATH = path.join(dir, 'x.db'); process.env.ALLOW_DEMO_REGISTER = '1'; process.env.BACKUP_DIR = path.join(dir, 'bk');
const { app } = await import(ROOT + '/server/src/index.js');
const dbm = await import(ROOT + '/server/src/db.js');
const { all, get, run, db } = dbm;
// contador de sentencias para detectar N+1
let stmts = 0; const origPrepare = db.prepare.bind(db); db.prepare = (sql) => { stmts++; return origPrepare(sql); };
function request(method, url, token, body, ip = '127.0.0.1') {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url, socket: { remoteAddress: ip }, httpVersion: '1.1', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) } });
    const res = Object.create(app.response); const chunks = [];
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(n, v) { this.headers[n.toLowerCase()] = v; }, getHeader(n) { return this.headers[n.toLowerCase()]; }, removeHeader(n) { delete this.headers[n.toLowerCase()]; }, writeHead(s) { this.statusCode = s; }, write(c) { chunks.push(Buffer.from(c)); return true; },
      end(c) { if (c) chunks.push(Buffer.from(c)); const b = Buffer.concat(chunks); let d = null; try { d = JSON.parse(b.toString()); } catch {} resolve({ status: this.statusCode, data: d, bytes: b.length }); } });
    app.handle(req, res, (e) => resolve({ status: 500, data: null, bytes: 0 }));
  });
}
const ms = (t0) => Number(process.hrtime.bigint() - t0) / 1e6;
const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
const out = {};
// registro y login (scrypt)
const tokens = [];
let t = process.hrtime.bigint();
for (let i = 0; i < COMPANIES; i++) {
  const r = (await request('POST', '/api/auth/register', '', { name: 'U' + i, email: `p${i}@t.local`, password: 'secret12', company_name: 'E' + i, accept_terms: true, demo: true }, '10.0.' + Math.floor(i / 250) + '.' + (i % 250 + 1))).data;
  tokens.push({ token: r.token, cid: r.user.company_id });
}
out.registro_empresa_ms = +(ms(t) / COMPANIES).toFixed(1);
t = process.hrtime.bigint(); await request('POST', '/api/auth/login', '', { email: 'p0@t.local', password: 'secret12' }); out.login_ms = +ms(t).toFixed(1);
// carga de datos: facturas por la API
const lat = [];
for (const [i, { token, cid }] of tokens.entries()) {
  const client = get("SELECT id FROM contacts WHERE company_id=? AND is_client=1 AND name NOT LIKE 'Consumidor%' ORDER BY id LIMIT 1", cid).id;
  const item = get("SELECT id FROM items WHERE company_id=? AND type='product' ORDER BY id LIMIT 1", cid).id;
  for (let k = 0; k < PER; k++) {
    const t0 = process.hrtime.bigint();
    const r = await request('POST', '/api/sales/invoice', token, { contact_id: client, lines: [{ item_id: item, description: 'x', quantity: 1, price: 10 + (k % 7) }] }, '10.1.' + i + '.1');
    lat.push(ms(t0)); if (r.status !== 201 && k === 0 && i === 0) console.log('crear factura falló', r.status);
  }
}
out.facturas_creadas = all('SELECT COUNT(*) n FROM sales_docs')[0].n;
out.crear_factura_ms = { p50: +pct(lat, 0.5).toFixed(2), p95: +pct(lat, 0.95).toFixed(2), media: +(lat.reduce((s, x) => s + x, 0) / lat.length).toFixed(2) };
out.crear_factura_por_segundo_un_proceso = Math.round(1000 / (lat.reduce((s, x) => s + x, 0) / lat.length));
out.tamano_db_MB = +(statSync(process.env.DB_PATH).size / 1048576).toFixed(1);
// lecturas típicas con conteo de sentencias SQL
const a = tokens[0].token;
async function measure(label, url, n = 40) {
  const times = []; let s0 = stmts, bytes = 0, status = 0;
  for (let i = 0; i < n; i++) { const t0 = process.hrtime.bigint(); const r = await request('GET', url, a, undefined, '10.9.' + (stmts % 200) + '.' + (label.length % 200 + 1)); times.push(ms(t0)); bytes = r.bytes; status = r.status; }
  out['GET ' + label] = { http: status, p50_ms: +pct(times, 0.5).toFixed(2), p95_ms: +pct(times, 0.95).toFixed(2), sentencias_por_peticion: Math.round((stmts - s0) / n), bytes };
}
await measure('/auth/me', '/api/auth/me');
await measure('/sales/invoice?limit=25', '/api/sales/invoice?limit=25');
await measure('/sales/invoice (sin límite)', '/api/sales/invoice');
await measure('/contacts?type=client&limit=25', '/api/contacts?type=client&limit=25');
await measure('/items?limit=20', '/api/items?limit=20');
await measure('/reports/dashboard', '/api/reports/dashboard');
await measure('/reports/receivables', '/api/reports/receivables');
await measure('/reports/dgii-607', '/api/reports/dgii-607', 10);
await measure('/pos/catalog (si existe)', '/api/pos/catalog?register_id=1', 10);
// crecimiento: la misma consulta de la empresa 0 con más datos totales
const base = out['GET /sales/invoice?limit=25'].p50_ms;
const { token: tn, cid: cn } = tokens[tokens.length - 1];
const clientN = get("SELECT id FROM contacts WHERE company_id=? AND is_client=1 AND name NOT LIKE 'Consumidor%' LIMIT 1", cn).id; const itemN = get("SELECT id FROM items WHERE company_id=? AND type='product' LIMIT 1", cn).id;
// duplica el total de facturas con otra empresa y vuelve a medir la consulta de la empresa 0
for (let k = 0; k < PER * 10; k++) await request('POST', '/api/sales/invoice', tn, { contact_id: clientN, lines: [{ item_id: itemN, description: 'x', quantity: 1, price: 5 }] }, '10.2.' + Math.floor(k / 1000) + '.1');
await measure('/sales/invoice?limit=25 (tras +' + PER * 10 + ' facturas ajenas)', '/api/sales/invoice?limit=25');
out.facturas_totales_final = all('SELECT COUNT(*) n FROM sales_docs')[0].n;
// planes de consulta: busca recorridos completos en tablas grandes
const plans = {};
for (const [name, sql, p] of [
  ['listar facturas', "SELECT * FROM sales_docs WHERE company_id=? AND doc_type='invoice' ORDER BY date DESC, id DESC LIMIT 25", [tokens[0].cid]],
  ['CxC por cliente', "SELECT contact_id, SUM(total-paid) FROM sales_docs WHERE company_id=? AND doc_type='invoice' AND status='open' GROUP BY contact_id", [tokens[0].cid]],
  ['movimientos de inventario por ítem', 'SELECT SUM(quantity) FROM inventory_movements WHERE item_id=?', [1]],
  ['líneas de una factura', 'SELECT * FROM sales_doc_lines WHERE doc_id=?', [1]],
  ['asientos por empresa/fecha', 'SELECT * FROM journal_entries WHERE company_id=? AND date>=?', [tokens[0].cid, '2026-01-01']],
  ['líneas de asiento por cuenta', 'SELECT SUM(debit) FROM journal_lines WHERE account_id=?', [1]],
  ['pagos por empresa', 'SELECT * FROM payments WHERE company_id=? ORDER BY date DESC LIMIT 25', [tokens[0].cid]],
]) plans[name] = origPrepare('EXPLAIN QUERY PLAN ' + sql).all(...p).map((r) => r.detail).join(' | ').slice(0, 130);
out.planes = plans;
// memoria
out.rss_MB = +(process.memoryUsage().rss / 1048576).toFixed(0);
console.log(JSON.stringify(out, null, 1)); process.exit(0);
