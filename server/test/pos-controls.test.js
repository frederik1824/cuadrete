import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-pos-controls-'));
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

test('POS: PIN de supervisor, límites de descuento/precio, ventas en espera y devolución con PIN', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let x = await request('/auth/register', 'POST', { name: 'Admin', email: 'adm@test.local', password: 'Strong-secret-123', company_name: 'POS ctl', accept_terms: true, demo: true });
  assert.equal(x.status, 201, JSON.stringify(x.data)); token = x.data.token; cid = x.data.user.company_id;
  const account = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
  const wh = get('SELECT id FROM warehouses WHERE company_id=?', cid).id;
  const tpl = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B02'", cid).id;
  const item = get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'", cid);
  const reg = (await request('/pos/registers', 'POST', { name: 'Caja 1', warehouse_id: wh, cash_account_id: account, template_id: tpl })).data;
  const cashier = insert('users', { company_id: cid, name: 'Caja', email: 'cashier@test.local', password_hash: 'x', role: 'cashier' });
  const ctoken = 'cashier-token'; insert('sessions', { token: ctoken, token_hash: hashToken(ctoken), user_id: cashier });
  const shift = (await request('/pos/shifts', 'POST', { register_id: reg.id, opening_amount: 0 }, ctoken)).data;
  assert.ok(shift.id, JSON.stringify(shift));
  const rate = get('SELECT percentage FROM taxes WHERE id=?', item.tax_id).percentage;
  const totalOf = (lines) => Math.round(lines.reduce((sum, l) => sum + Math.round(l.quantity * l.price * (1 - (l.discount_pct || 0) / 100) * 100) / 100 * (1 + rate / 100), 0) * 100) / 100;
  const sale = (lines, extra = {}, tk = ctoken) => request('/pos/sales', 'POST', { shift_id: shift.id, lines, payments: [{ method: 'cash', amount: totalOf(lines) }], cash_tendered: 100000, ...extra }, tk);
  const line = (o = {}) => ({ item_id: item.id, quantity: 1, price: item.price, discount_pct: 0, tax_id: item.tax_id, ...o });

  // Parámetros: el cajero los lee, no los cambia
  assert.equal((await request('/pos/settings', 'GET', undefined, ctoken)).data.max_discount_pct, 10);
  assert.equal((await request('/pos/settings', 'PUT', { max_discount_pct: 50 }, ctoken)).status, 403);

  // Descuento dentro del límite pasa; por encima exige supervisor
  assert.equal((await sale([line({ discount_pct: 10 })])).status, 201);
  let r = await sale([line({ discount_pct: 30 })]);
  assert.equal(r.status, 403); assert.equal(r.data.code, 'supervisor_required');
  // Cambio de precio sin permiso: exige supervisor
  r = await sale([line({ price: item.price - 100 })]);
  assert.equal(r.status, 403); assert.equal(r.data.code, 'supervisor_required');

  // PIN: solo el administrador lo define (4–8 dígitos); el cajero no
  assert.equal((await request('/pos/pin', 'PUT', { pin: '12' })).status, 400);
  assert.equal((await request('/pos/pin', 'PUT', { pin: '4321' }, ctoken)).status, 403);
  assert.equal((await request('/pos/pin', 'PUT', { pin: '4321' })).status, 200);
  assert.equal((await request('/pos/authorize', 'POST', { pin: '0000', action: 'discount', shift_id: shift.id }, ctoken)).status, 403);
  const auth = await request('/pos/authorize', 'POST', { pin: '4321', action: 'discount', detail: '30 %', shift_id: shift.id }, ctoken);
  assert.equal(auth.status, 200, JSON.stringify(auth.data)); assert.ok(auth.data.token);
  // La autorización es de un solo propósito: sirve para descuento, no para precio
  assert.equal((await sale([line({ discount_pct: 30 })], { auth_token: auth.data.token })).status, 201);
  r = await sale([line({ price: item.price - 100 })], { auth_token: auth.data.token });
  assert.equal(r.status, 403);
  // Varias autorizaciones a la vez (descuento + precio)
  const authP = await request('/pos/authorize', 'POST', { pin: '4321', action: 'price', shift_id: shift.id }, ctoken);
  assert.equal((await sale([line({ price: item.price - 100, discount_pct: 30 })], { auth_token: [auth.data.token, authP.data.token] })).status, 201);
  // Un token alterado no sirve
  assert.equal((await sale([line({ discount_pct: 30 })], { auth_token: auth.data.token.slice(0, -2) + 'xx' })).status, 403);
  assert.equal(get('SELECT COUNT(*) n FROM pos_authorizations WHERE company_id=?', cid).n, 2);
  // Con permiso de cambiar precio ya no hace falta
  assert.equal((await request('/pos/settings', 'PUT', { allow_price_edit: 1, max_discount_pct: 40 })).status, 200);
  assert.equal((await sale([line({ price: item.price - 100, discount_pct: 35 })])).status, 201);
  // El administrador no necesita autorización
  const adminSale = await sale([line({ discount_pct: 90 })], {}, token);
  assert.notEqual(adminSale.status, 403, JSON.stringify(adminSale.data));

  // Ventas en espera
  const held = await request('/pos/held', 'POST', { register_id: reg.id, label: 'Cliente 1', payload: { lines: [{ item_id: item.id, quantity: 2, discount_pct: 0 }], contact_id: null } }, ctoken);
  assert.equal(held.status, 201);
  assert.equal((await request('/pos/held', 'POST', { register_id: reg.id, payload: { lines: [] } }, ctoken)).status, 400);
  const list = await request(`/pos/held?register_id=${reg.id}`, 'GET', undefined, ctoken);
  assert.equal(list.data.length, 1); assert.equal(list.data[0].payload.lines[0].quantity, 2);
  assert.equal((await request(`/pos/held/${held.data.id}`, 'DELETE', undefined, ctoken)).status, 200);
  assert.equal((await request(`/pos/held?register_id=${reg.id}`, 'GET', undefined, ctoken)).data.length, 0);

  // Otra empresa no ve ni borra lo ajeno
  const other = await request('/auth/register', 'POST', { name: 'B', email: 'b@test.local', password: 'Strong-secret-123', company_name: 'POS B', accept_terms: true, demo: true });
  const h2 = await request('/pos/held', 'POST', { register_id: reg.id, payload: { lines: [{ item_id: item.id, quantity: 1 }] } }, ctoken);
  assert.equal((await request(`/pos/held/${h2.data.id}`, 'DELETE', undefined, other.data.token)).status, 404);
  assert.equal((await request(`/pos/held?register_id=${reg.id}`, 'GET', undefined, other.data.token)).status, 400);

  // Devolución con PIN obligatorio
  const inv = (await request('/pos/shifts/' + shift.id + '/sales', 'GET', undefined, ctoken)).data[0];
  assert.equal((await request('/pos/settings', 'PUT', { pin_returns: 1 })).status, 200);
  const detail = (await request(`/sales/invoice/${inv.id}`)).data;
  const ret = { invoice_id: inv.id, shift_id: shift.id, lines: [{ line_id: detail.lines[0].id, quantity: 1 }] };
  r = await request('/pos/returns', 'POST', ret, ctoken);
  assert.equal(r.status, 403); assert.equal(r.data.code, 'supervisor_required');
  const authR = await request('/pos/authorize', 'POST', { pin: '4321', action: 'return', shift_id: shift.id }, ctoken);
  assert.equal((await request('/pos/returns', 'POST', { ...ret, auth_token: authR.data.token }, ctoken)).status, 201);
});
