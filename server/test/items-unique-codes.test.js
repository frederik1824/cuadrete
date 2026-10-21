import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'items-codes-'));
process.env.DB_PATH = path.join(dir, 'db.sqlite');
const { app } = await import('../src/index.js');
const { insert, get, run } = await import('../src/db.js');

function request(method, url, token, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    const headers = {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
    };
    Object.assign(req, { method, url: `/api${url}`, headers, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(n, v) { this.headers[n] = v; }, getHeader(n) { return this.headers[n]; },
      removeHeader(n) { delete this.headers[n]; }, writeHead(s) { this.statusCode = s; }, write() {},
      end(chunk) { let data; try { data = JSON.parse(String(chunk)); } catch { data = String(chunk); } resolve({ status: this.statusCode, data }); },
    });
    app.handle(req, res, (error) => resolve({ status: error?.status || 500, data: { error: error?.message } }));
  });
}

const register = async (email, company) => (await request('POST', '/auth/register', '', {
  name: 'Dueño', email, password: 'clave-segura-123', company_name: company, accept_terms: true,
})).data;

test('SKU y código de barras no se pueden repetir dentro de una empresa', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = await register('a@codigos.test', 'Empresa A');
  const b = await register('b@codigos.test', 'Empresa B');
  const create = (token, body) => request('POST', '/items', token, { type: 'product', price: 10, ...body });

  const first = await create(a.token, { name: 'Perfume Uno', reference: 'SKU-100', barcode: '7501000000011' });
  assert.equal(first.status, 201);

  // Mismo SKU (sin importar mayúsculas ni espacios) y mismo código de barras: se rechazan con el nombre del producto
  const dupSku = await create(a.token, { name: 'Perfume Dos', reference: '  sku-100 ' });
  assert.equal(dupSku.status, 409);
  assert.match(dupSku.data.error, /SKU "sku-100" ya está en uso por el producto "Perfume Uno"/);
  const dupBarcode = await create(a.token, { name: 'Perfume Tres', barcode: '7501000000011' });
  assert.equal(dupBarcode.status, 409);
  assert.match(dupBarcode.data.error, /código de barras "7501000000011" ya está en uso por el producto "Perfume Uno"/);

  // Los vacíos no cuentan: varios productos sin SKU ni código de barras
  assert.equal((await create(a.token, { name: 'Sin códigos 1', reference: '', barcode: '' })).status, 201);
  assert.equal((await create(a.token, { name: 'Sin códigos 2' })).status, 201);

  // Otra empresa puede usar los mismos códigos
  assert.equal((await create(b.token, { name: 'Perfume B', reference: 'SKU-100', barcode: '7501000000011' })).status, 201);

  // Edición: conservar los propios códigos es válido; tomar los de otro producto no
  const second = (await create(a.token, { name: 'Perfume Cuatro', reference: 'SKU-200', barcode: '7501000000028' })).data;
  assert.equal((await request('PUT', `/items/${second.id}`, a.token, { name: 'Perfume Cuatro v2', reference: 'SKU-200' })).status, 200);
  const stealSku = await request('PUT', `/items/${second.id}`, a.token, { reference: 'SKU-100' });
  assert.equal(stealSku.status, 409);
  const stealBarcode = await request('PUT', `/items/${second.id}`, a.token, { barcode: '7501000000011' });
  assert.equal(stealBarcode.status, 409);
  assert.equal(get('SELECT reference FROM items WHERE id=?', second.id).reference, 'SKU-200', 'el rechazo no cambia nada');

  // Un producto inactivo sigue reservando su código
  run('UPDATE items SET active=0 WHERE id=?', first.data.id);
  assert.equal((await create(a.token, { name: 'Reutiliza inactivo', reference: 'SKU-100' })).status, 409);
});

test('las variantes no chocan con SKU existentes y la importación respeta los códigos', async () => {
  const c = await register('c@codigos.test', 'Empresa C');
  const cid = c.company.id;
  const parent = (await request('POST', '/items', c.token, { type: 'product', name: 'Camisa', price: 20, reference: 'CAM' })).data;
  // Ya existe un producto con el SKU que le tocaría a la primera variante
  insert('items', { company_id: cid, type: 'product', name: 'Otro', price: 1, reference: 'CAM-1' });
  const variants = await request('POST', `/items/${parent.id}/variants`, c.token, { attributes: [{ name: 'Talla', values: ['S', 'M'] }] });
  assert.equal(variants.status, 201);
  const refs = get("SELECT group_concat(reference) refs FROM items WHERE parent_id=?", parent.id).refs.split(',').sort();
  assert.deepEqual(refs, ['CAM-2', 'CAM-3'], 'las variantes saltan el SKU ocupado');

  // Importación: el SKU existente actualiza; un código de barras ajeno se rechaza fila por fila
  await request('POST', '/items', c.token, { type: 'product', name: 'Gorra', price: 5, reference: 'GOR', barcode: '111' });
  const imported = await request('POST', '/catalog/items/import', c.token, {
    items: [
      { nombre: 'Gorra nueva', sku: 'GOR', precio: 6, codigo_barra: '111' },
      { nombre: 'Zapato', sku: 'ZAP', precio: 30, codigo_barra: '111' },
      { nombre: 'Medias', sku: 'MED', precio: 3, codigo_barra: '222' },
    ],
  });
  assert.equal(imported.status, 200);
  assert.equal(imported.data.updated, 1);
  assert.equal(imported.data.imported, 1);
  assert.equal(imported.data.failed, 1);
  assert.match(imported.data.errors[0].error, /código de barras "111" ya está en uso por el producto "Gorra"/);

  // Informe de duplicados ya existentes (datos previos a la regla)
  insert('items', { company_id: cid, type: 'product', name: 'Medias duplicadas', price: 3, reference: 'med' });
  const report = (await request('GET', '/items-duplicates', c.token)).data;
  const group = report.groups.find((item) => item.field === 'reference' && item.code.toLowerCase() === 'med');
  assert.ok(group, 'se informa el SKU repetido');
  assert.equal(group.items.length, 2);
  assert.equal((await request('GET', '/items-duplicates', '')).status, 401);
});
