import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
const dir = mkdtempSync(path.join(tmpdir(), 'devs-dgii-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.RNC_REGISTRY_PATH = path.join(dir, 'registry.db');
const { DatabaseSync } = await import('node:sqlite');
let odooRequests = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { odooRequests++; return new Response('{}', { status: 200 }); };
Object.assign(process.env, { ODOO_URL: 'https://odoo-simulator.test', ODOO_DB: 'test', ODOO_USER: 'readonly', ODOO_API_KEY: 'test-key' });
const { app } = await import('../src/index.js');
let token;

async function request(url, method = 'GET', body, auth = token) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (e) => e && reject(e));
  });
}


const { insert } = await import('../src/db.js');
const { suggestRegistry } = await import('../src/rnc-registry.js');

test('sugerencias DGII: límites, privacidad, aislamiento y ausencia de Odoo', async (t) => {
  t.after(() => { globalThis.fetch = originalFetch; rmSync(dir, { recursive: true, force: true }); });
  const register = async (suffix) => {
    const result = await request('/auth/register', 'POST', { name: 'Admin', email: `suggest-${suffix}@test.local`,
      password: 'Strong-secret-123', company_name: suffix, accept_terms: true, demo: false });
    assert.equal(result.status, 201);
    return result.data;
  };
  const a = await register('a'), b = await register('b');
  token = a.token;
  assert.equal((await request('/dgii/rnc-suggest?q=133', 'GET', undefined, '')).status, 401);
  assert.deepEqual((await request('/dgii/rnc-suggest?q=133')).data, { items: [] });
  const db = new DatabaseSync(process.env.RNC_REGISTRY_PATH);
  db.exec('CREATE TABLE registry (rnc TEXT PRIMARY KEY, name TEXT, status TEXT); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)');
  const add = db.prepare('INSERT INTO registry VALUES (?, ?, ?)');
  for (let i = 0; i < 12; i++) {
    add.run(String(133000000 + i), `Empresa ${i}`, i ? 'ACTIVO' : 'SUSPENDIDO');
    add.run(String(13300000000 + i), `Persona ${i}`, 'ACTIVO');
  }
  add.run('134000000', 'Otro prefijo', 'ACTIVO');
  // 2000 cédulas antes de una empresa: no puede recorrer más filas para completarla.
  for (let i = 0; i < 2000; i++) add.run(String(15500000000 + i), 'Persona', 'ACTIVO');
  add.run('155999999', 'Fuera de ventana', 'ACTIVO');
  db.close();
  insert('contacts', { company_id: a.user.company_id, name: 'Contacto propio', identification: '133-00000-0', active: 1 });
  insert('contacts', { company_id: a.user.company_id, name: 'Inactivo', identification: '133000001', active: 0 });
  const response = await request('/dgii/rnc-suggest?q=133');
  assert.equal(response.status, 200);
  const items = response.data.items;
  assert.equal(items.length, 8);
  assert.ok(items.every((row) => /^133\d{6}$/.test(row.rnc)));
  assert.deepEqual(items.map((row) => row.rnc), items.map((row) => row.rnc).sort());
  for (const row of items) assert.deepEqual(Object.keys(row).sort(), ['name', 'registered', 'rnc', 'status']);
  assert.equal(items[0].registered, true);
  assert.ok(items.slice(1).every((row) => row.registered === false));
  assert.deepEqual((await request('/dgii/rnc-suggest?q=1-33')).data, response.data);
  for (const q of ['13', '', 'abc', '133000000', '13300000000']) {
    assert.deepEqual((await request(`/dgii/rnc-suggest?q=${q}`)).data, { items: [] });
  }
  assert.equal((await request('/dgii/rnc-suggest?q=13300000')).data.items.length, 8);
  assert.deepEqual((await request('/dgii/rnc-suggest?q=155')).data, { items: [] });
  assert.deepEqual(suggestRegistry('13'), []);
  const other = await request('/dgii/rnc-suggest?q=133', 'GET', undefined, b.token);
  assert.ok(other.data.items.every((row) => row.registered === false));
  // El contador pertenece a la empresa, incluso para prefijos vacíos.
  const { limit } = await import('../src/routes/auth.js');
  for (let i = 0; i < 600; i++) {
    try { limit(`rnc-suggest:${a.user.company_id}`, 600, 600000, { set() {} }); } catch (error) { assert.equal(error.status, 429); break; }
  }
  assert.equal((await request('/dgii/rnc-suggest?q=133')).status, 429);
  assert.equal((await request('/dgii/rnc-suggest?q=133', 'GET', undefined, b.token)).status, 200);
  assert.equal(odooRequests, 0);
});
