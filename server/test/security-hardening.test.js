import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
const dir = mkdtempSync(path.join(tmpdir(), 'security-hardening-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.ALLOWED_ORIGINS = 'https://app.ejemplo.test';
const { app } = await import('../src/index.js');
const { db, get } = await import('../src/db.js');
let remote = 0;
function request(method, url, token, body, { headers = {}, raw } = {}) {
  return new Promise((resolve, reject) => {
    const payload = raw !== undefined ? Buffer.from(raw) : body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...headers }, socket: { remoteAddress: `127.4.${Math.floor(++remote / 250)}.${remote % 250 + 1}` }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s) { this.statusCode = s; }, write() {}, end(chunk) { const text = String(chunk || 'null'); let data; try { data = JSON.parse(text); } catch { data = text; } resolve({ status: this.statusCode, data, headers: this.headers, text }); } });
    app.handle(req, res, reject);
  });
}

after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

test('seguridad: cabeceras, CORS, errores sin detalles internos, límites y rutas protegidas', async () => {

  // Cabeceras de seguridad y sin huella del servidor.
  const health = await request('GET', '/health');
  assert.equal(health.headers['x-content-type-options'], 'nosniff');
  assert.equal(health.headers['x-frame-options'], 'DENY');
  assert.match(health.headers['content-security-policy'], /default-src 'self'/);
  assert.match(health.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(health.headers['content-security-policy'], /object-src 'none'/);
  assert.ok(health.headers['referrer-policy'] && health.headers['permissions-policy']);
  assert.equal(health.headers['x-powered-by'], undefined);

  // CORS: solo orígenes permitidos.
  const foreign = await request('GET', '/health', null, undefined, { headers: { origin: 'https://evil.example' } });
  assert.equal(foreign.headers['access-control-allow-origin'], undefined, 'un origen ajeno no recibe CORS');
  const allowed = await request('GET', '/health', null, undefined, { headers: { origin: 'https://app.ejemplo.test' } });
  assert.equal(allowed.headers['access-control-allow-origin'], 'https://app.ejemplo.test');

  // Errores: JSON roto y cuerpos enormes no filtran detalles del analizador.
  const broken = await request('POST', '/auth/login', null, undefined, { raw: '{bad' });
  assert.equal(broken.status, 400);
  assert.doesNotMatch(broken.text, /position|Expected|column/i);
  const huge = await request('POST', '/auth/login', null, undefined, { raw: JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(300000) }) });
  assert.equal(huge.status, 413);
  assert.doesNotMatch(huge.text, /limit|bytes/i);

  // Rutas protegidas: sin sesión, 401 y sin datos.
  for (const url of ['/items', '/contacts', '/sales/invoice', '/payroll/employees', '/backups', '/platform/overview', '/payment-reports', '/notifications', '/service-orders', '/loyalty/settings']) {
    const r = await request('GET', url);
    assert.equal(r.status, 401, `${url} sin sesión: ${r.status}`);
  }
  assert.equal((await request('GET', '/items', 'token-inventado')).status, 401);
  assert.equal((await request('GET', '/items', `${'a'.repeat(64)}`)).status, 401);

  // Cuenta de prueba para los controles autenticados.
  const reg = await request('POST', '/auth/register', '', { name: 'Admin', email: 'sec@test.local', password: 'Secret-test-123', company_name: 'Empresa Seg', accept_terms: true });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const token = reg.data.token;
  const cid = reg.data.user.company_id;
  const contact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cid).id;

  // El servidor verifica importes: precios negativos, enormes y cantidades absurdas se rechazan.
  const invoice = (line) => request('POST', '/sales/invoice', token, { contact_id: contact, date: '2026-01-10', lines: [{ description: 'Producto', ...line }] });
  for (const line of [{ quantity: 1, price: -500 }, { quantity: 1, price: 1e12 }, { quantity: 1e9, price: 1 }, { quantity: 0, price: 10 }, { quantity: -2, price: 10 }])
    assert.equal((await invoice(line)).status, 400, JSON.stringify(line));
  const ok = await invoice({ quantity: 2, price: 150 });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.total, 300, 'el total lo calcula el servidor');
  const forged = await request('POST', '/sales/invoice', token, { contact_id: contact, date: '2026-01-11', total: 1, subtotal: 1, paid: 999999, lines: [{ description: 'Producto', quantity: 3, price: 100 }] });
  assert.equal(forged.status, 201);
  assert.equal(forged.data.total, 300, 'total, subtotal y pagado enviados por el cliente se ignoran');
  assert.equal(forged.data.paid, 0);

  // Inyección SQL: las búsquedas con comillas y sentencias no rompen ni devuelven de más.
  const before = get('SELECT COUNT(*) n FROM items WHERE company_id=?', cid).n;
  for (const q of ["' OR 1=1 --", "'; DROP TABLE items; --", '" OR ""="', '%', '\\', "1' UNION SELECT password_hash FROM users --"]) {
    for (const url of [`/items?q=${encodeURIComponent(q)}`, `/contacts?q=${encodeURIComponent(q)}`, `/sales/invoice?q=${encodeURIComponent(q)}`]) {
      const r = await request('GET', url, token);
      assert.ok([200, 400].includes(r.status), `${url}: ${r.status}`);
      assert.doesNotMatch(r.text, /password_hash|scrypt/i);
    }
  }
  assert.equal(get('SELECT COUNT(*) n FROM items WHERE company_id=?', cid).n, before);
  assert.ok(get("SELECT name FROM sqlite_master WHERE type='table' AND name='items'"), 'la tabla items sigue existiendo');

  // Enlaces de recuperación: el vencido y el inventado no sirven y no revelan si el correo existe.
  const known = await request('POST', '/auth/forgot-password', '', { email: 'sec@test.local' });
  const unknown = await request('POST', '/auth/forgot-password', '', { email: 'nadie@test.local' });
  assert.equal(known.status, unknown.status);
  assert.equal(JSON.stringify(known.data), JSON.stringify(unknown.data), 'misma respuesta exista o no el correo');
  assert.equal((await request('POST', '/auth/reset-password', '', { token: 'f'.repeat(64), password: 'Nueva-clave-123' })).status, 400);
});

test('seguridad: los eventos sospechosos se registran sin datos personales', async () => {
  const lines = [];
  const original = console.warn;
  console.warn = (...args) => { lines.push(args.join(' ')); };
  try {
    for (let i = 0; i < 6; i++) await request('POST', '/auth/login', '', { email: 'victima@test.local', password: `mala-clave-${i}` });
  } finally { console.warn = original; }
  const events = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e?.tipo === 'seguridad');
  assert.ok(events.some((e) => e.evento === 'login_fallido'), 'registra los intentos fallidos');
  assert.ok(events.some((e) => e.evento === 'login_bloqueado'), 'registra el bloqueo temporal');
  assert.doesNotMatch(JSON.stringify(events), /victima@test\.local|mala-clave/, 'sin correo ni contraseña en claro');
  assert.ok(events.every((e) => !e.cuenta || /^[a-f0-9]{12}$/.test(e.cuenta)));
});
