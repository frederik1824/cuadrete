import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-pos-credit-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { addDays, today } = await import('../src/lib.js');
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

test('POS: venta a crédito con límite, crédito a favor como pago y comprobante fiscal con RNC', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let x = await request('/auth/register', 'POST', { name: 'Admin', email: 'cr@test.local', password: 'Strong-secret-123', company_name: 'POS crédito', accept_terms: true, demo: true });
  assert.equal(x.status, 201, JSON.stringify(x.data)); token = x.data.token; cid = x.data.user.company_id;
  const account = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
  const wh = get('SELECT id FROM warehouses WHERE company_id=?', cid).id;
  const tpl = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B02'", cid).id;
  const b01 = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B01'", cid).id;
  const item = get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'", cid);
  const rate = get('SELECT percentage FROM taxes WHERE id=?', item.tax_id).percentage;
  const reg = (await request('/pos/registers', 'POST', { name: 'Caja 1', warehouse_id: wh, cash_account_id: account, template_id: tpl })).data;
  const cashier = insert('users', { company_id: cid, name: 'Caja', email: 'caja-cr@test.local', password_hash: 'x', role: 'cashier' });
  const ctoken = 'cashier-token-cr'; insert('sessions', { token: ctoken, token_hash: hashToken(ctoken), user_id: cashier });
  const shift = (await request('/pos/shifts', 'POST', { register_id: reg.id, opening_amount: 0 }, ctoken)).data;
  const clientId = insert('contacts', { company_id: cid, name: 'Cliente fiscal de prueba', id_type: 'RNC', identification: '131000002', is_client: 1, is_provider: 0, credit_limit: 0 });
  const client = get('SELECT id, identification FROM contacts WHERE id=?', clientId);
  run('UPDATE contacts SET credit_limit=?, payment_term_days=15 WHERE id=?', 3000, client.id);
  const lines = (q) => [{ item_id: item.id, quantity: q, price: item.price, discount_pct: 0, tax_id: item.tax_id }];
  const total = (q) => Math.round(q * item.price * (1 + rate / 100) * 100) / 100;
  const sale = (body, tk = ctoken) => request('/pos/sales', 'POST', { shift_id: shift.id, ...body }, tk);

  // A crédito: deshabilitado por defecto; consumidor final no puede
  let r = await sale({ lines: lines(1), contact_id: client.id, credit: true });
  assert.equal(r.status, 403);
  await request('/pos/settings', 'PUT', { allow_credit: 1 });
  r = await sale({ lines: lines(1), credit: true });
  assert.equal(r.status, 400); assert.match(r.data.error, /cliente identificado/);

  // Crédito dentro del límite, con abono inicial
  r = await sale({ lines: lines(1), contact_id: client.id, credit: true, payments: [{ method: 'cash', amount: 500 }], cash_tendered: 500 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(Math.abs(r.data.balance - (total(1) - 500)) < 0.01);
  const inv = get('SELECT * FROM sales_docs WHERE id=?', r.data.invoice_id);
  assert.equal(inv.status, 'open'); assert.equal(inv.due_date, addDays(today(), 15));
  // Excede el límite: bloquea con motivo; el permiso de supervisor no sustituye la excepción de administrador.
  r = await sale({ lines: lines(3), contact_id: client.id, credit: true });
  assert.equal(r.status, 403); assert.match(r.data.block_reason, /límite de crédito/);
  r = await sale({ lines: lines(3), contact_id: client.id, credit: true, override_credit: true });
  assert.equal(r.status, 403);
  run("UPDATE users SET role='admin' WHERE id=?", cashier);
  r = await sale({ lines: lines(3), contact_id: client.id, credit: true, override_credit: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  run("UPDATE users SET role='cashier' WHERE id=?", cashier);
  const info = (await request(`/pos/customers/${client.id}/credit`, 'GET', undefined, ctoken)).data;
  assert.equal(info.credit_limit, 3000); assert.ok(info.owed > 3000);

  // Crédito a favor (anticipo) como forma de pago
  const adv = await request('/payments/in', 'POST', { contact_id: client.id, account_id: account, date: '2026-10-10', method: 'cash', advance: true, amount: 2000 });
  assert.equal(adv.status, 201, JSON.stringify(adv.data));
  assert.equal((await request(`/pos/customers/${client.id}/credit`, 'GET', undefined, ctoken)).data.advance_total, 2000);
  const need = total(1);
  r = await sale({ lines: lines(1), contact_id: client.id, advance_amount: need });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.balance, 0);
  assert.equal(get('SELECT status FROM sales_docs WHERE id=?', r.data.invoice_id).status, 'closed');
  assert.ok(Math.abs((await request(`/pos/customers/${client.id}/credit`, 'GET', undefined, ctoken)).data.advance_total - (2000 - need)) < 0.01);
  // Más de lo disponible: se rechaza
  assert.equal((await sale({ lines: lines(8), contact_id: client.id, advance_amount: 5000 })).status, 400);
  // Mixto: crédito a favor + efectivo
  const rest = total(1) - 100;
  r = await sale({ lines: lines(1), contact_id: client.id, advance_amount: 100, payments: [{ method: 'cash', amount: rest }], cash_tendered: rest });
  assert.equal(r.status, 201, JSON.stringify(r.data));

  // Crédito fiscal (B01) exige RNC: consumidor final → 400; cliente con RNC → 201
  r = await sale({ lines: lines(1), template_id: b01, payments: [{ method: 'cash', amount: total(1) }], cash_tendered: total(1) });
  assert.equal(r.status, 400); assert.match(r.data.error, /RNC o cédula/);
  r = await sale({ lines: lines(1), template_id: b01, contact_id: client.id, payments: [{ method: 'cash', amount: total(1) }], cash_tendered: total(1) });
  assert.equal(r.status, 201, JSON.stringify(r.data));

  // El ticket informa el saldo pendiente
  const credSale = get("SELECT id FROM sales_docs WHERE company_id=? AND payment_method='credit' AND status='open' ORDER BY id LIMIT 1", cid).id;
  assert.ok((await request(`/pos/sales/${credSale}/ticket`, 'GET', undefined, ctoken)).data.doc.balance > 0);
  // Aislamiento: otra empresa no consulta el crédito de este cliente
  const other = await request('/auth/register', 'POST', { name: 'B', email: 'cr2@test.local', password: 'Strong-secret-123', company_name: 'POS B', accept_terms: true, demo: true });
  assert.equal((await request(`/pos/customers/${client.id}/credit`, 'GET', undefined, other.data.token)).status, 404);
});
