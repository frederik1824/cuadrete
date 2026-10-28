import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-items-export-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');

function request(url, token, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const bytes = body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body));
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(bytes.length ? { 'content-type': 'application/json', 'content-length': String(bytes.length) } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { const raw = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || ''); resolve({ status: this.statusCode, headers: this.headers, body: raw }); } });
    app.handle(req, res, (err) => err && reject(err));
  });
}
async function register(suffix) {
  const r = await request('/auth/register', '', 'POST', { name: 'Admin', email: `item-export-${suffix}@test.local`, password: 'secret-pass-1', company_name: `Export ${suffix}`, accept_terms: true });
  assert.equal(r.status, 201, r.body);
  return JSON.parse(r.body);
}

test('exporta CSV de productos completo, filtrado, seguro y aislado por empresa', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = await register('a'); const b = await register('b');
  const cidA = a.user.company_id, cidB = b.user.company_id;
  const category = get('SELECT id FROM item_categories WHERE company_id=? LIMIT 1', cidA)?.id;
  const withImage = insert('items', { company_id: cidA, type: 'product', name: '=1+1;"línea\n2"', reference: '+REF', category_id: category, unit: 'ud', price: 12, cost: 4, quantity: 3, active: 1 });
  insert('item_images', { company_id: cidA, item_id: withImage, data: 'imagen' });
  insert('items', { company_id: cidA, type: 'service', name: 'Servicio local', price: 20, active: 0 });
  insert('items', { company_id: cidB, type: 'product', name: 'Privado empresa B', price: 1 });

  const response = await request('/items/export', a.token);
  assert.equal(response.status, 200);
  assert.equal(response.headers['Content-Type'], 'text/csv; charset=utf-8');
  assert.match(response.headers['Content-Disposition'], /^attachment; filename="productos-\d{4}-\d{2}-\d{2}\.csv"$/);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.ok(response.body.startsWith('\uFEFF'));
  const csv = response.body.slice(1);
  const firstThree = csv.split('\r\n').slice(0, 3);
  assert.equal(firstThree[0], '"id";"nombre";"referencia";"tipo";"categoría";"unidad";"precio";"costo";"impuesto %";"existencia";"activo";"tiene imagen";"variante"');
  assert.match(firstThree[1], /'=1\+1;""línea\n2""/);
  assert.ok(firstThree[1].includes('"\'+REF"'));
  assert.match(firstThree[1], /;"Sí";"Sí";"No"$/);
  assert.ok(!csv.includes('Privado empresa B'));
  assert.ok(csv.includes('\r\n'));
  assert.match(csv, /"Servicio local".*;"No";"No";"No"/);

  const filtered = await request('/items/export?type=service&q=Servicio', a.token);
  assert.equal(filtered.status, 200);
  assert.ok(filtered.body.includes('Servicio local'));
  assert.ok(!filtered.body.includes('=1+1'));
  const noInventoryProfile = insert('role_profiles', { company_id: cidA, name: 'Sin inventario', permissions: JSON.stringify({ inventory: 'none' }) });
  const noInventoryUser = insert('users', { company_id: cidA, name: 'Sin inventario', email: 'item-export-denied@test.local', password_hash: 'x', role: 'user', profile_id: noInventoryProfile });
  const deniedToken = 'item-export-denied-token';
  insert('sessions', { token: deniedToken, token_hash: hashToken(deniedToken), user_id: noInventoryUser });
  assert.equal((await request('/items/export', deniedToken)).status, 403);
  // Este endpoint específico debe ser resuelto antes de /items/:id.
  assert.notEqual((await request('/items/export', a.token)).status, 404);
});
