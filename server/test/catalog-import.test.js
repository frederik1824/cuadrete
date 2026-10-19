import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-catalog-import-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get } = await import('../src/db.js');
let token, companyId;

async function request(url, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), authorization: `Bearer ${token}` }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('importación CSV crea, actualiza, reporta errores y registra stock', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await request('/auth/register', 'POST', { name: 'Admin', email: 'catalog-import@test.local', password: 'Strong-secret-123', company_name: 'Importador test', accept_terms: true, demo: true });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  token = registered.data.token; companyId = registered.data.user.company_id;
  const template = await request('/catalog/items/template');
  assert.equal(template.status, 200);
  assert.equal(template.data.csv.trim(), 'nombre,sku,codigo_barra,precio,costo,tasa_itbis,tipo,categoria,cantidad_inicial');

  const csv = [
    'nombre;sku;codigo_barra;precio;costo;tasa_itbis;tipo;categoria;cantidad_inicial',
    '"Artículo, nuevo";NEW-1;779;100;60;18;product;Oficina;5',
    'Mouse revisado;MOU-01;880;1200;600;18;product;Tecnología;2',
    ';BAD-1;;100;50;18;product;General;0',
    'Servicio de instalación;SRV-1;;0;0;0;service;Servicios;4',
  ].join('\n');
  const imported = await request('/catalog/items/import', 'POST', { csv });
  assert.equal(imported.status, 200, JSON.stringify(imported.data));
  assert.deepEqual({ total: imported.data.total, imported: imported.data.imported, updated: imported.data.updated, failed: imported.data.failed },
    { total: 4, imported: 2, updated: 1, failed: 1 });
  assert.equal(imported.data.errors[0].row, 4);
  assert.match(imported.data.errors[0].error, /nombre es obligatorio/);
  const created = get("SELECT * FROM items WHERE company_id=? AND reference='NEW-1'", companyId);
  assert.equal(created.name, 'Artículo, nuevo'); assert.equal(created.barcode, '779'); assert.equal(created.price, 100);
  const category = get('SELECT name FROM item_categories WHERE id=?', created.category_id);
  assert.equal(category.name, 'Oficina');
  const defaultWh = get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', companyId).id;
  assert.equal(get("SELECT quantity FROM inventory_movements WHERE company_id=? AND item_id=? AND ref_type='adjustment' AND note='Cantidad inicial' ORDER BY id DESC LIMIT 1", companyId, created.id).quantity, 5);
  assert.equal(get('SELECT warehouse_id FROM inventory_movements WHERE company_id=? AND item_id=? ORDER BY id DESC LIMIT 1', companyId, created.id).warehouse_id, defaultWh);
  const updated = get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'", companyId);
  assert.equal(updated.price, 1200); assert.equal(updated.cost, 600); assert.equal(updated.barcode, '880');
  assert.equal(get('SELECT SUM(quantity) q FROM inventory_movements WHERE item_id=? AND warehouse_id=?', updated.id, defaultWh).q, 42);
  assert.equal(get("SELECT type FROM items WHERE company_id=? AND reference='SRV-1'", companyId).type, 'service');
  assert.equal(get("SELECT COUNT(*) n FROM inventory_movements WHERE item_id=(SELECT id FROM items WHERE reference='SRV-1')",).n, 0);
  assert.ok(all("SELECT id FROM journal_entries WHERE company_id=? AND ref_type='adjustment'", companyId).length >= 2);

  const jsonImport = await request('/catalog/items/import', 'POST', { items: [{ nombre: 'Ítem JSON', sku: 'JSON-1', precio: 10, tipo: 'product', cantidad_inicial: 3 }] });
  assert.equal(jsonImport.status, 200, JSON.stringify(jsonImport.data));
  assert.equal(jsonImport.data.imported, 1);
  assert.equal(get("SELECT quantity FROM items WHERE company_id=? AND reference='JSON-1'", companyId).quantity, 3);
});
