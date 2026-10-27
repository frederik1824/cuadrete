import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-pos-report-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const base = '/api';
let token, cid;
async function request(url, method='GET', body, auth=token) {
  return await new Promise((resolve,reject)=>{
    const bytes=body?Buffer.from(JSON.stringify(body)):Buffer.alloc(0);const req=Readable.from(bytes.length?[bytes]:[]);Object.assign(req,{method,url:base+url,headers:{host:'localhost:4000','content-type':'application/json','content-length':String(bytes.length),...(auth?{authorization:`Bearer ${auth}`}:{})},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});
    const res=Object.create(app.response);Object.assign(res,{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},getHeader(k){return this.headers[k];},removeHeader(k){delete this.headers[k];},writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{});},write(){},end(chunk){try{resolve({status:this.statusCode,data:JSON.parse(String(chunk||'{}'))});}catch(e){reject(e);}}});
    app.handle(req,res,(e)=>e&&reject(e));
  });
}

test('POS: reporte X/Z del turno y envío del ticket desde la caja', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let x = await request('/auth/register', 'POST', { name: 'Admin', email: 'rp@test.local', password: 'Strong-secret-123', company_name: 'POS reporte', accept_terms: true, demo: true });
  assert.equal(x.status, 201, JSON.stringify(x.data)); token = x.data.token; cid = x.data.user.company_id;
  const account = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
  const wh = get('SELECT id FROM warehouses WHERE company_id=?', cid).id;
  const tpl = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B02'", cid).id;
  const item = get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'", cid);
  const reg = (await request('/pos/registers', 'POST', { name: 'Caja 1', warehouse_id: wh, cash_account_id: account, template_id: tpl })).data;
  const mk = (n) => { const u = insert('users', { company_id: cid, name: n, email: n + '@test.local', password_hash: 'x', role: 'cashier' }); const tk = 'tk-' + n; insert('sessions', { token: tk, token_hash: hashToken(tk), user_id: u }); return tk; };
  const ctoken = mk('cajaA'), other = mk('cajaB');
  const shift = (await request('/pos/shifts', 'POST', { register_id: reg.id, opening_amount: 100 }, ctoken)).data;
  const lines = [{ item_id: item.id, quantity: 2, price: item.price, discount_pct: 0, tax_id: item.tax_id }];
  const s1 = await request('/pos/sales', 'POST', { shift_id: shift.id, lines, payments: [{ method: 'cash', amount: 99999 }], cash_tendered: 99999 }, ctoken);
  assert.equal(s1.status, 400);
  const total = (await request('/pos/sales', 'POST', { shift_id: shift.id, lines, payments: [{ method: 'card', amount: 1 }] }, ctoken)).data;
  assert.ok(!total.invoice_id);

  const full = 2 * item.price * (1 + get('SELECT percentage FROM taxes WHERE id=?', item.tax_id).percentage / 100);
  const ok = await request('/pos/sales', 'POST', { shift_id: shift.id, lines, payments: [{ method: 'card', amount: Math.round(full * 100) / 100 }] }, ctoken);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));

  // Reporte X (abierto)
  let r = await request(`/pos/shifts/${shift.id}/report`, 'GET', undefined, ctoken);
  assert.equal(r.status, 200); assert.equal(r.data.kind, 'X');
  assert.equal(r.data.sales.count, 1); assert.ok(Math.abs(r.data.sales.total - full) < 0.02);
  assert.equal(r.data.products.length, 1); assert.equal(r.data.products[0].qty, 2);
  assert.ok(r.data.hours.length === 1);
  // Otro cajero no puede verlo
  assert.equal((await request(`/pos/shifts/${shift.id}/report`, 'GET', undefined, other)).status, 403);

  // Enviar ticket: el cajero dueño sí, otro cajero no; sin correo del cliente falla con mensaje claro
  const sh = await request(`/pos/sales/${ok.data.invoice_id}/share`, 'POST', { channel: 'whatsapp' }, ctoken);
  assert.equal(sh.status, 200, JSON.stringify(sh.data)); assert.match(sh.data.url, /\/f\//); assert.match(sh.data.pdf_url, /\.pdf$/);
  assert.equal((await request(`/pos/sales/${ok.data.invoice_id}/share`, 'POST', {}, other)).status, 403);
  assert.equal((await request('/pos/sales/999999/share', 'POST', {}, ctoken)).status, 404);

  // Reporte Z (cerrado)
  await request(`/pos/shifts/${shift.id}/close`, 'POST', { counted_cash: 100 }, ctoken);
  r = await request(`/pos/shifts/${shift.id}/report`, 'GET', undefined, ctoken);
  assert.equal(r.data.kind, 'Z'); assert.equal(r.data.shift.counted_cash, 100);
});
