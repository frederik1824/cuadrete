import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'units-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, run, insert, all } = await import('../src/db.js');

function request(method, url, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' } });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; },
      writeHead(code, h) { this.statusCode = code; Object.assign(this.headers, h || {}); return this; },
      write(chunk) { this.body = (this.body || '') + chunk; return true; },
      end(chunk) { if (chunk) this.body = (this.body || '') + chunk; this.emit('finish'); let data = null; try { data = JSON.parse(this.body); } catch {} resolve({ status: this.statusCode, data }); } });
    app.handle(req, res, reject);
  });
}
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };

test('NM8: compra en botellas, inventario en ml y recetas (kits)', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const reg = ok(await request('POST', '/auth/register', { name: 'Admin', email: 'bar@units.test', password: 'Strong-pass-22', company_name: 'Bar', accept_terms: true, demo: true }), 'registro');
  const T = reg.token, cid = reg.user.company_id;
  const provider = ok(await request('POST', '/contacts', { name: 'Distribuidora', is_client: 0, is_provider: 1 }, T), 'proveedor').id;
  const stock = (id) => get('SELECT quantity FROM items WHERE id=?', id).quantity;
  const bill = (lines, extra = {}) => request('POST', '/purchases/bill', { contact_id: provider, lines, ...extra }, T);
  let ron;

  await t.test('validación de la unidad de compra en el artículo', async () => {
    const base = { name: 'Ron Brugal', type: 'product', unit: 'ml', price: 3, cost: 0 };
    assert.equal((await request('POST', '/items', { ...base, purchase_factor: 750 }, T)).status, 400, 'factor sin nombre');
    assert.equal((await request('POST', '/items', { ...base, purchase_unit: 'botella' }, T)).status, 400, 'nombre sin factor');
    assert.equal((await request('POST', '/items', { ...base, purchase_unit: 'botella', purchase_factor: -5 }, T)).status, 400, 'factor negativo');
    ron = ok(await request('POST', '/items', { ...base, purchase_unit: 'botella', purchase_factor: 750 }, T), 'ron');
    assert.equal(ron.purchase_factor, 750);
  });

  await t.test('comprar 2 botellas: el total no cambia, el inventario sube 1.500 ml a 2 por ml', async () => {
    const b = ok(await bill([{ item_id: ron.id, quantity: 2, price: 1500, in_purchase_unit: true }]), 'compra');
    assert.equal(get('SELECT subtotal FROM purchase_docs WHERE id=?', b.id).subtotal, 3000, 'el total de la factura es de 2 botellas');
    assert.equal(get('SELECT quantity FROM purchase_doc_lines WHERE doc_id=?', b.id).quantity, 2, 'la línea conserva 2 botellas');
    assert.equal(stock(ron.id), 1500);
    const mv = get("SELECT quantity, unit_cost FROM inventory_movements WHERE ref_type='purchase' AND ref_id=? AND item_id=?", b.id, ron.id);
    assert.equal(mv.quantity, 1500); assert.equal(mv.unit_cost, 2);
    assert.equal(get('SELECT cost FROM items WHERE id=?', ron.id).cost, 2);
    const inv = get(`SELECT ROUND(SUM(l.debit - l.credit),2) v FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id
      WHERE e.company_id=? AND a.system_key='inventory' AND e.ref_id=? AND e.ref_type='purchase'`, cid, b.id);
    assert.equal(inv.v, 3000, 'el asiento lleva el valor de 2 botellas a inventario');
    ron.bill = b.id;
  });

  await t.test('una línea sin la marca se compra en unidades base; sin unidad de compra se rechaza', async () => {
    const b = ok(await bill([{ item_id: ron.id, quantity: 100, price: 2 }]), 'compra en ml');
    assert.equal(stock(ron.id), 1600);
    assert.equal(get('SELECT unit_factor FROM purchase_doc_lines WHERE doc_id=?', b.id).unit_factor, null);
    const plain = ok(await request('POST', '/items', { name: 'Servilletas', type: 'product', unit: 'ud', price: 1, cost: 0 }, T), 'artículo simple');
    assert.equal((await bill([{ item_id: plain.id, quantity: 1, price: 10, in_purchase_unit: true }])).status, 400);
  });

  await t.test('costo con 4 decimales para artículos con unidad de compra', async () => {
    const gin = ok(await request('POST', '/items', { name: 'Ginebra', type: 'product', unit: 'ml', price: 3, cost: 0, purchase_unit: 'botella', purchase_factor: 750 }, T), 'ginebra');
    ok(await bill([{ item_id: gin.id, quantity: 1, price: 1000, in_purchase_unit: true }]), 'compra');
    assert.equal(get('SELECT cost FROM items WHERE id=?', gin.id).cost, 1.3333);
  });

  await t.test('receta: un cóctel (kit) descuenta 60 ml de ron y 1 refresco al venderse', async () => {
    const coke = ok(await request('POST', '/items', { name: 'Coca-Cola', type: 'product', unit: 'ud', price: 60, cost: 20 }, T), 'refresco');
    ok(await bill([{ item_id: coke.id, quantity: 10, price: 20 }]), 'compra de refrescos');
    const kit = insert('items', { company_id: cid, type: 'kit', name: 'Cuba libre', price: 250, unit: 'ud', track_inventory: 1 });
    insert('kit_components', { kit_id: kit, item_id: ron.id, quantity: 60 }); insert('kit_components', { kit_id: kit, item_id: coke.id, quantity: 1 });
    const ronBefore = stock(ron.id), cokeBefore = stock(coke.id);
    ok(await request('POST', '/sales/invoice', { contact_id: get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cid).id, lines: [{ item_id: kit, quantity: 3, price: 250 }] }, T), 'venta de cócteles');
    assert.equal(stock(ron.id), ronBefore - 180); assert.equal(stock(coke.id), cokeBefore - 3);
    const cogs = get(`SELECT ROUND(SUM(l.debit),2) v FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id
      WHERE e.company_id=? AND a.system_key='cogs' AND e.ref_type='sales'`, cid).v;
    assert.equal(cogs, round2(180 * 2 + 3 * 20), 'costo de venta: 180 ml × 2 + 3 refrescos × 20');
  });

  await t.test('editar y anular la compra recalculan el inventario en ml', async () => {
    const b = ok(await bill([{ item_id: ron.id, quantity: 1, price: 1500, in_purchase_unit: true }]), 'compra extra');
    const before = stock(ron.id);
    ok(await request('PUT', `/purchases/bill/${b.id}`, { contact_id: provider, lines: [{ item_id: ron.id, quantity: 3, price: 1500, in_purchase_unit: true }] }, T), 'editar a 3 botellas');
    assert.equal(stock(ron.id), before + 1500, 'de 1 a 3 botellas = +1.500 ml');
    ok(await request('POST', `/purchases/bill/${b.id}/void`, { reason: 'Prueba' }, T), 'anular');
    assert.equal(stock(ron.id), before - 750, 'anulada: se retiran las 3 botellas (2.250 ml)');
    assert.equal(get('SELECT unit_factor FROM purchase_doc_lines WHERE doc_id=?', b.id).unit_factor, 750);
  });

  await t.test('el libro sigue balanceado', async () => {
    const s = get('SELECT ROUND(SUM(l.debit),2) d, ROUND(SUM(l.credit),2) c FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.company_id=?', cid);
    assert.equal(s.d, s.c);
    assert.equal(all("SELECT 1 FROM purchase_docs WHERE company_id=? AND status='void'", cid).length, 1);
  });
});
const round2 = (n) => Math.round(n * 100) / 100;
