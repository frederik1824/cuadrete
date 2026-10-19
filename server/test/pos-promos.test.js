import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-pos-promo-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const base = '/api';
let token, cid;
async function request(url, method='GET', body, auth=token) {
  return await new Promise((resolve,reject)=>{
    const bytes=body?Buffer.from(JSON.stringify(body)):Buffer.alloc(0);const req=Readable.from(bytes.length?[bytes]:[]);Object.assign(req,{method,url:base+url,headers:{'content-type':'application/json','content-length':String(bytes.length),...(auth?{authorization:`Bearer ${auth}`}:{})},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});
    const res=Object.create(app.response);Object.assign(res,{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},getHeader(k){return this.headers[k];},removeHeader(k){delete this.headers[k];},writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{});},write(){},end(chunk){try{resolve({status:this.statusCode,data:JSON.parse(String(chunk||'{}'))});}catch(e){reject(e);}}});
    app.handle(req,res,(e)=>e&&reject(e));
  });
}

test('POS: promociones automáticas, lista de precios del cliente, venta por peso y combos', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let x = await request('/auth/register', 'POST', { name: 'Admin', email: 'pm@test.local', password: 'Strong-secret-123', company_name: 'POS promos', accept_terms: true, demo: true });
  assert.equal(x.status, 201, JSON.stringify(x.data)); token = x.data.token; cid = x.data.user.company_id;
  const account = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
  const wh = get('SELECT id FROM warehouses WHERE company_id=?', cid).id;
  const tpl = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B02'", cid).id;
  const item = get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'", cid);
  const rate = get('SELECT percentage FROM taxes WHERE id=?', item.tax_id).percentage;
  const reg = (await request('/pos/registers', 'POST', { name: 'Caja 1', warehouse_id: wh, cash_account_id: account, template_id: tpl })).data;
  const cashier = insert('users', { company_id: cid, name: 'Caja', email: 'caja-pm@test.local', password_hash: 'x', role: 'cashier' });
  const ctoken = 'cashier-token-pm'; insert('sessions', { token: ctoken, token_hash: hashToken(ctoken), user_id: cashier });
  const shift = (await request('/pos/shifts', 'POST', { register_id: reg.id, opening_amount: 0 }, ctoken)).data;
  const line = (q, price = item.price) => [{ item_id: item.id, quantity: q, price, discount_pct: 0, tax_id: item.tax_id }];
  const totalOf = (q, price = item.price, off = 0) => Math.round(Math.round(q * price * 100) / 100 * (1 - off) * (1 + rate / 100) * 100) / 100;
  const sale = (lines, extra = {}, tk = ctoken) => request('/pos/sales', 'POST', { shift_id: shift.id, lines, ...extra }, tk);
  const payFor = (amount) => ({ payments: [{ method: 'cash', amount }], cash_tendered: amount });

  // Solo el administrador crea promociones; se validan los datos
  assert.equal((await request('/pos/promotions', 'POST', { name: 'x', kind: 'percent', percent: 10 }, ctoken)).status, 403);
  assert.equal((await request('/pos/promotions', 'POST', { name: 'x', kind: 'bogo', buy_qty: 2, pay_qty: 2 })).status, 400);
  assert.equal((await request('/pos/promotions', 'POST', { name: 'x', kind: 'percent', percent: 150 })).status, 400);
  const p3x2 = await request('/pos/promotions', 'POST', { name: 'Lleva 3 paga 2', kind: 'bogo', buy_qty: 3, pay_qty: 2, item_id: item.id });
  assert.equal(p3x2.status, 201, JSON.stringify(p3x2.data));
  assert.equal((await request('/pos/promotions', 'GET', undefined, ctoken)).data.length, 1);

  // 3 unidades: paga 2 (el servidor aplica la promoción, no la pantalla)
  let r = await sale(line(3), payFor(totalOf(3, item.price, 1 / 3)));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // 2 unidades: no alcanza la promoción
  r = await sale(line(2), payFor(totalOf(2)));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Promoción vencida o inactiva no aplica
  await request(`/pos/promotions/${p3x2.data.id}`, 'PUT', { ...p3x2.data, ends_on: '2020-01-01' });
  assert.equal((await request('/pos/promotions', 'GET', undefined, ctoken)).data.length, 0);
  r = await sale(line(3), payFor(totalOf(3)));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // La promoción no cuenta como descuento manual: un 10% de promoción no exige supervisor aunque el máximo sea menor
  await request('/pos/settings', 'PUT', { max_discount_pct: 5 });
  const p10 = await request('/pos/promotions', 'POST', { name: '10% todo', kind: 'percent', percent: 10 });
  r = await sale(line(1), payFor(totalOf(1, item.price, 0.1)));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  await request(`/pos/promotions/${p10.data.id}`, 'DELETE');

  // Lista de precios del cliente: su precio no requiere supervisor; otro precio sí
  const client = get("SELECT id FROM contacts WHERE company_id=? AND is_client=1 AND name<>'Consumidor final' ORDER BY id LIMIT 1", cid).id;
  const list = insert('price_lists', { company_id: cid, name: 'Mayorista', type: 'value', percentage: 0, is_default: 0, active: 1 });
  run('INSERT INTO price_list_items (list_id, item_id, price) VALUES (?,?,?)', list, item.id, 100);
  run('UPDATE contacts SET price_list_id=? WHERE id=?', list, client);
  const pl = (await request(`/pos/price-lists/${list}`, 'GET', undefined, ctoken)).data;
  assert.equal(pl.prices[item.id], 100);
  r = await sale(line(1, 100), { contact_id: client, ...payFor(totalOf(1, 100)) });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await sale(line(1, 90), { contact_id: client, ...payFor(totalOf(1, 90)) });
  assert.equal(r.status, 403); assert.equal(r.data.code, 'supervisor_required');
  assert.equal((await request('/pos/price-lists/999999', 'GET', undefined, ctoken)).status, 404);

  // Venta por peso: unidad en libras admite decimales y el catálogo lo marca
  run("UPDATE items SET unit='Libra' WHERE id=?", item.id);
  const cat = (await request(`/pos/catalog?register_id=${reg.id}`, 'GET', undefined, ctoken)).data;
  assert.equal(cat.items.find((i) => i.id === item.id).fractional, 1);
  r = await sale(line(2.5), payFor(totalOf(2.5)));
  assert.equal(r.status, 201, JSON.stringify(r.data));

  // Combo: disponibilidad según el inventario de sus componentes
  const comp = get("SELECT id, quantity FROM items WHERE company_id=? AND id<>? AND type='product' AND track_inventory=1 AND quantity>=4 LIMIT 1", cid, item.id);
  const kit = insert('items', { company_id: cid, type: 'kit', name: 'Combo prueba', price: 500, track_inventory: 0, unit: 'Unidad' });
  insert('kit_components', { kit_id: kit, item_id: comp.id, quantity: 2 });
  const cat2 = (await request(`/pos/catalog?register_id=${reg.id}`, 'GET', undefined, ctoken)).data;
  const k = cat2.items.find((i) => i.id === kit);
  assert.equal(k.is_kit, 1); assert.equal(k.quantity, Math.floor(comp.quantity / 2));
});
