import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'hosp-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, run, all } = await import('../src/db.js');
const { addMovement } = await import('../src/lib.js');

function request(method, url, body, token, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, socket: { remoteAddress: '127.0.0.1' } });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; },
      writeHead(code, h) { this.statusCode = code; Object.assign(this.headers, h || {}); return this; },
      write(chunk) { this.body = (this.body || '') + chunk; return true; },
      end(chunk) { if (chunk) this.body = (this.body || '') + chunk; this.emit('finish'); let data = null; try { data = JSON.parse(this.body); } catch {} resolve({ status: this.statusCode, data }); } });
    app.handle(req, res, reject);
  });
}
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const enable = (cid, key) => run('INSERT OR REPLACE INTO company_modules(company_id, module_key, enabled) VALUES(?, ?, 1)', cid, key);
let keySeq = 0; const key = () => ({ 'idempotency-key': `hosp-test-key-${String(++keySeq).padStart(8, '0')}` });
const round2 = (n) => Math.round(n * 100) / 100;

test('POS de hostelería: órdenes, comandas, cobro, propina legal y aislamiento (NM6)', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const reg = async (email, name) => ok(await request('POST', '/auth/register', { name: 'Admin', email, password: 'Strong-pass-22', company_name: name, accept_terms: true, demo: true }), 'registro');
  const a = await reg('a@hosp.test', 'Restaurante A'), b = await reg('b@hosp.test', 'Otra');
  const T = a.token, cid = a.user.company_id;
  const account = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
  const wh = get('SELECT id FROM warehouses WHERE company_id=?', cid).id;
  const tpl = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B02'", cid).id;
  const item = get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'", cid);
  const item2 = ok(await request('POST', '/items', { name: 'Tostones', type: 'product', price: 200, cost: 50, unit: 'ud', tax_id: item.tax_id }, T), 'artículo 2');
  addMovement(cid, { item_id: item2.id, date: '2026-01-01', quantity: 100, unit_cost: 50, ref_type: 'adjustment', ref_id: 0, warehouse_id: wh });
  const itbis = get('SELECT percentage FROM taxes WHERE id=?', item.tax_id).percentage;
  const registerId = ok(await request('POST', '/pos/registers', { name: 'Salón', warehouse_id: wh, cash_account_id: account, template_id: tpl }, T), 'caja').id;
  const shiftId = ok(await request('POST', '/pos/shifts', { register_id: registerId, opening_amount: 0 }, T), 'turno').id;
  const stock = (id) => get('SELECT quantity FROM items WHERE id=?', id).quantity;
  const invoices = () => get("SELECT COUNT(*) n FROM sales_docs WHERE company_id=? AND doc_type='invoice'", cid).n;
  let table1, table2, order;

  await t.test('módulo apagado → 403; encendido solo para A', async () => {
    assert.equal((await request('GET', '/hospitality/layout', null, T)).status, 403);
    enable(cid, 'hospitality_restaurant'); enable(cid, 'hospitality_bar');
    assert.equal((await request('GET', '/hospitality/layout', null, T)).status, 200);
    assert.equal((await request('GET', '/hospitality/layout', null, b.token)).status, 403);
  });

  await t.test('salones y mesas; el estado de la mesa es derivado', async () => {
    const area = ok(await request('POST', '/hospitality/areas', { name: 'Terraza' }, T), 'salón');
    table1 = ok(await request('POST', '/hospitality/tables', { area_id: area.id, name: 'Mesa 1', seats: 4 }, T), 'mesa 1');
    table2 = ok(await request('POST', '/hospitality/tables', { area_id: area.id, name: 'Mesa 2' }, T), 'mesa 2');
    const layout = ok(await request('GET', '/hospitality/layout', null, T), 'layout');
    assert.deepEqual(layout.areas[0].tables.map((x) => x.status), ['free', 'free']);
    assert.equal((await request('POST', '/hospitality/tables', { area_id: 9999, name: 'X' }, T)).status, 404);
  });

  await t.test('abrir cuenta: una sola por mesa; cuenta de barra sin mesa', async () => {
    assert.equal((await request('POST', '/hospitality/orders', { kind: 'restaurant', table_id: table1.id }, T)).status, 400, 'sin turno');
    order = ok(await request('POST', '/hospitality/orders', { kind: 'restaurant', table_id: table1.id, shift_id: shiftId, guests: 3 }, T), 'abrir');
    assert.equal((await request('POST', '/hospitality/orders', { kind: 'restaurant', table_id: table1.id, shift_id: shiftId }, T)).status, 409);
    assert.equal(ok(await request('GET', '/hospitality/layout', null, T), 'layout').areas[0].tables.find((x) => x.id === table1.id).status, 'occupied');
    const tab = ok(await request('POST', '/hospitality/orders', { kind: 'bar', tab_name: 'Carlos', shift_id: shiftId }, T), 'cuenta de barra');
    assert.equal(tab.table_id, null);
    assert.equal((await request('POST', '/hospitality/orders', { kind: 'bar', shift_id: shiftId }, T)).status, 400, 'sin mesa ni nombre');
    assert.equal((await request('POST', '/hospitality/orders', { kind: 'otro', shift_id: shiftId }, T)).status, 400);
  });

  await t.test('líneas, bloqueo optimista y comanda idempotente sin tocar inventario', async () => {
    const stock0 = stock(item.id);
    let o = ok(await request('POST', `/hospitality/orders/${order.id}/lines`, { item_id: item.id, quantity: 2, note: 'sin cebolla' }, T), 'línea 1');
    assert.equal((await request('POST', `/hospitality/orders/${order.id}/lines`, { item_id: item2.id, quantity: 1, version: 0 }, T)).status, 409, 'versión vieja');
    o = ok(await request('POST', `/hospitality/orders/${order.id}/lines`, { item_id: item2.id, quantity: 1, version: o.version }, T), 'línea 2');
    assert.equal(o.lines.length, 2);
    const k = key();
    const first = ok(await request('POST', `/hospitality/orders/${order.id}/send`, {}, T, k), 'enviar');
    const again = ok(await request('POST', `/hospitality/orders/${order.id}/send`, {}, T, k), 'reenviar con la misma clave');
    assert.equal(again.ticket_id, first.ticket_id);
    assert.equal(get('SELECT COUNT(*) n FROM hosp_tickets WHERE order_id=?', order.id).n, 1, 'un solo ticket');
    assert.equal((await request('POST', `/hospitality/orders/${order.id}/send`, {}, T, key())).status, 400, 'nada nuevo que enviar');
    assert.equal(stock(item.id), stock0, 'la comanda no mueve inventario');
    assert.equal(invoices(), 0, 'ni emite documentos fiscales');
    assert.equal((await request('PUT', `/hospitality/orders/${order.id}/lines/${o.lines[0].id}`, { quantity: 5 }, T)).status, 409, 'línea enviada no se edita');
  });

  await t.test('anular una línea enviada exige motivo y avisa a cocina', async () => {
    const extra = ok(await request('POST', `/hospitality/orders/${order.id}/lines`, { item_id: item2.id, quantity: 1 }, T), 'línea extra');
    const line = extra.lines.at(-1);
    ok(await request('POST', `/hospitality/orders/${order.id}/send`, {}, T, key()), 'enviar 2');
    assert.equal((await request('POST', `/hospitality/orders/${order.id}/lines/${line.id}/void`, {}, T)).status, 400, 'sin motivo');
    const o = ok(await request('POST', `/hospitality/orders/${order.id}/lines/${line.id}/void`, { reason: 'Cliente se arrepintió' }, T), 'anular');
    assert.equal(o.lines.find((l) => l.id === line.id).status, 'void');
    assert.ok(o.tickets.some((x) => x.kind === 'void'));
  });

  await t.test('cobro: propina legal automática, inventario una sola vez y reintento idempotente', async () => {
    ok(await request('PUT', '/hospitality/settings', { legal_tip: true }, T), 'activar propina');
    const stock0 = stock(item.id), docs0 = invoices();
    const subtotal = 2 * item.price;           // línea 1: 2 unidades
    const total = round2(subtotal * (1 + itbis / 100 + 0.10) + 200 * (1 + itbis / 100 + 0.10));
    const body = { payments: [{ method: 'cash', amount: total }], line_ids: undefined };
    assert.equal((await request('POST', `/hospitality/orders/${order.id}/pay`, { payments: [{ method: 'cash', amount: 1 }] }, T, key())).status, 400, 'pago que no cubre');
    const preview = ok(await request('GET', `/hospitality/orders/${order.id}/preview`, null, T), 'vista previa');
    assert.equal(preview.total, total, 'la vista previa coincide con lo que se cobra'); assert.equal(preview.legal_tip, round2((subtotal + 200) * 0.10));
    assert.equal(ok(await request('GET', `/hospitality/orders/${order.id}/preview?no_legal_tip=1`, null, T), 'sin propina').legal_tip, 0);
    assert.ok(ok(await request('GET', '/hospitality/catalog', null, T), 'catálogo').items.some((i) => i.id === item.id));
    assert.ok(ok(await request('GET', '/hospitality/tickets', null, T), 'tickets').length >= 1);
    const k = key();
    const paid = ok(await request('POST', `/hospitality/orders/${order.id}/pay`, body, T, k), 'cobrar');
    const doc = get('SELECT * FROM sales_docs WHERE id=?', paid.invoice_id);
    assert.equal(doc.total, total); assert.equal(doc.tip, round2((subtotal + 200) * 0.10), 'propina legal 10 % sobre el subtotal sin ITBIS');
    assert.equal(paid.order_closed, true);
    assert.equal(stock(item.id), stock0 - 2, 'inventario descontado una vez');
    assert.equal(get('SELECT status FROM hosp_orders WHERE id=?', order.id).status, 'closed');
    const replay = ok(await request('POST', `/hospitality/orders/${order.id}/pay`, body, T, k), 'reintento');
    assert.equal(replay.invoice_id, paid.invoice_id);
    assert.equal(invoices(), docs0 + 1, 'una sola factura'); assert.equal(stock(item.id), stock0 - 2);
    assert.equal((await request('POST', `/hospitality/orders/${order.id}/pay`, body, T, key())).status, 409, 'cuenta ya cerrada');
    const sums = get('SELECT ROUND(SUM(l.debit),2) d, ROUND(SUM(l.credit),2) c FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.company_id=?', cid);
    assert.equal(sums.d, sums.c, 'asientos balanceados');
    assert.ok(get("SELECT 1 FROM hosp_bills WHERE sales_doc_id=?", paid.invoice_id));
  });

  await t.test('cuenta dividida, propina quitada con motivo y anulación', async () => {
    const o = ok(await request('POST', '/hospitality/orders', { kind: 'restaurant', table_id: table2.id, shift_id: shiftId }, T), 'abrir mesa 2');
    let cur = ok(await request('POST', `/hospitality/orders/${o.id}/lines`, { item_id: item2.id, quantity: 1 }, T), 'l1');
    cur = ok(await request('POST', `/hospitality/orders/${o.id}/lines`, { item_id: item2.id, quantity: 1 }, T), 'l2');
    const [l1, l2] = cur.lines;
    const part = round2(200 * (1 + itbis / 100));
    assert.equal((await request('POST', `/hospitality/orders/${o.id}/pay`, { line_ids: [l1.id], no_legal_tip: true, payments: [{ method: 'cash', amount: part }] }, T, key())).status, 400, 'quitar propina sin motivo');
    const p1 = ok(await request('POST', `/hospitality/orders/${o.id}/pay`, { line_ids: [l1.id], no_legal_tip: true, tip_waiver_reason: 'Cortesía de la casa', payments: [{ method: 'cash', amount: part }] }, T, key()), 'parte 1');
    assert.equal(p1.order_closed, false);
    assert.equal(get('SELECT tip FROM sales_docs WHERE id=?', p1.invoice_id).tip, 0);
    assert.equal((await request('POST', `/hospitality/orders/${o.id}/void`, { reason: 'x' }, T)).status, 409, 'con partes cobradas no se anula');
    const p2 = ok(await request('POST', `/hospitality/orders/${o.id}/pay`, { line_ids: [l2.id], payments: [{ method: 'card', amount: round2(200 * (1 + itbis / 100 + 0.10)) }] }, T, key()), 'parte 2');
    assert.equal(p2.order_closed, true);
    assert.equal(get('SELECT COUNT(*) n FROM hosp_bills WHERE order_id=?', o.id).n, 2);
    const spare = ok(await request('POST', '/hospitality/orders', { kind: 'restaurant', table_id: table2.id, shift_id: shiftId }, T), 'mesa libre otra vez');
    assert.equal((await request('POST', `/hospitality/orders/${spare.id}/void`, {}, T)).status, 400, 'motivo obligatorio');
    assert.equal(ok(await request('POST', `/hospitality/orders/${spare.id}/void`, { reason: 'Se fueron' }, T), 'anular').status, 'void');
  });

  await t.test('transferir una cuenta de barra a una mesa', async () => {
    const tab = all("SELECT id FROM hosp_orders WHERE company_id=? AND tab_name='Carlos'", cid)[0];
    const moved = ok(await request('POST', `/hospitality/orders/${tab.id}/transfer`, { table_id: table2.id }, T), 'transferir');
    assert.equal(moved.table_id, table2.id); assert.equal(moved.tab_name, null);
    const other = ok(await request('POST', '/hospitality/orders', { kind: 'bar', tab_name: 'Ana', shift_id: shiftId }, T), 'otra cuenta');
    assert.equal((await request('POST', `/hospitality/orders/${other.id}/transfer`, { table_id: table2.id }, T)).status, 409, 'mesa destino ocupada');
  });

  await t.test('aislamiento entre empresas', async () => {
    enable(b.user.company_id, 'hospitality_restaurant');
    for (const [m, url, body] of [['GET', `/hospitality/orders/${order.id}`], ['POST', `/hospitality/orders/${order.id}/lines`, { item_id: item.id }], ['POST', `/hospitality/orders/${order.id}/send`, {}],
      ['POST', `/hospitality/orders/${order.id}/pay`, { payments: [] }], ['POST', `/hospitality/orders/${order.id}/void`, { reason: 'x' }], ['PUT', `/hospitality/tables/${table1.id}`, { name: 'Robada' }]])
      assert.equal((await request(m, url, body, b.token, key())).status, 404, `${m} ${url}`);
    assert.equal(ok(await request('GET', '/hospitality/orders', null, b.token), 'lista B').length, 0);
    assert.equal((await request('POST', '/hospitality/orders', { kind: 'restaurant', table_id: table1.id, shift_id: shiftId }, b.token)).status, 400, 'turno de otra empresa');
    assert.equal(ok(await request('GET', '/hospitality/layout', null, b.token), 'layout B').areas.length, 0);
  });
});
