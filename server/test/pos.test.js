import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-pos-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { cleanupIdempotencyKeys } = await import('../src/idempotency.js');
const base = '/api';
let token, cid, registerId, shiftId, invoiceId, itemId;
async function request(url, method='GET', body, auth=token, extraHeaders={}) {
  return await new Promise((resolve,reject)=>{
    const bytes=body?Buffer.from(JSON.stringify(body)):Buffer.alloc(0);const req=Readable.from(bytes.length?[bytes]:[]);Object.assign(req,{method,url:base+url,headers:{'content-type':'application/json','content-length':String(bytes.length),...(auth?{authorization:`Bearer ${auth}`}:{}) ,...extraHeaders},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});
    const res=Object.create(app.response);Object.assign(res,{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},getHeader(k){return this.headers[k];},removeHeader(k){delete this.headers[k];},writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{});},write(){},end(chunk){this.emit('finish');try{resolve({status:this.statusCode,data:JSON.parse(String(chunk||'{}')),headers:this.headers});}catch(e){reject(e);}}});
    app.handle(req,res,(e)=>e&&reject(e));
  });
}
test('POS full workflow, permissions and shift constraints', async (t) => {
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let x=await request('/auth/register','POST',{name:'Admin',email:'admin@test.local',password:'Strong-secret-123',company_name:'POS test', accept_terms: true,demo:true});
  assert.equal(x.status,201,JSON.stringify(x.data));token=x.data.token;cid=x.data.user.company_id;
  const account=get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'",cid).id;
  const wh=get('SELECT id FROM warehouses WHERE company_id=?',cid).id;
  const tpl=get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B02'",cid).id;
  const item=get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'",cid);itemId=item.id;
  const extraTax=insert('taxes',{company_id:cid,name:'Impuesto adicional POS',percentage:2,type:'ITBIS'});
  run('UPDATE items SET tax_ids=? WHERE id=?',JSON.stringify([item.tax_id,extraTax]),itemId);
  let contacts=await request('/pos/contacts?q=Consumidor');assert.ok(contacts.data.some(c=>c.name==='Consumidor final'));
  x=await request('/pos/registers','POST',{name:'Caja 1',warehouse_id:wh,cash_account_id:account,template_id:tpl});assert.equal(x.status,201);registerId=x.data.id;assert.ok(x.data.default_contact_id);
  let catalog=await request(`/pos/catalog?register_id=${registerId}`);assert.equal(catalog.status,200);assert.equal(catalog.data.items.find(i=>i.id===itemId).tax_rate,20);assert.ok(catalog.data.templates.some(t=>t.id===tpl));
  let lookup=await request('/pos/items/lookup?code=MOU-01');assert.equal(lookup.data.tax_rate,20);
  x=await request('/pos/shifts','POST',{register_id:registerId,opening_amount:100});assert.equal(x.status,201);shiftId=x.data.id;
  assert.equal((await request('/pos/shifts','POST',{register_id:registerId,opening_amount:0})).status,409);
  const qty0=get('SELECT quantity FROM items WHERE id=?',itemId).quantity;
  const idempotencyKey='pos-sale-key-000001';
  const salePayload={shift_id:shiftId,lines:[{item_id:itemId,quantity:1,price:950,tax_id:item.tax_id}],payments:[{method:'cash',amount:500},{method:'card',amount:621}],cash_tendered:600};
  x=await request('/pos/sales','POST',salePayload,token,{'idempotency-key':idempotencyKey});
  assert.equal(x.status,201,JSON.stringify(x.data));assert.equal(x.data.change,100);invoiceId=x.data.invoice_id;
  const replay=await request('/pos/sales','POST',salePayload,token,{'idempotency-key':idempotencyKey});
  assert.equal(replay.status,201);assert.equal(replay.headers['Idempotent-Replay'],'true');assert.deepEqual(replay.data,x.data);
  assert.equal((await request('/pos/sales','POST',{...salePayload,notes:'otro'},token,{'idempotency-key':idempotencyKey})).status,409);
  assert.equal((await request('/pos/sales','POST',salePayload,token,{'idempotency-key':'bad key'})).status,400);
  assert.equal(get("SELECT COUNT(*) n FROM sales_docs WHERE company_id=? AND doc_type='invoice'",cid).n,1);
  run(`INSERT INTO idempotency_keys(company_id,key,route,request_hash,status,created_at)
    VALUES(?,?,'/api/pos/sales','expired-hash','pending',datetime('now','-11 minutes'))`,cid,'pos-expired-pending-0001');
  const expiredReplay=await request('/pos/sales','POST',{shift_id:shiftId,lines:[],payments:[]},token,{'idempotency-key':'pos-expired-pending-0001'});
  assert.equal(expiredReplay.status,400);
  assert.equal(get('SELECT id FROM idempotency_keys WHERE company_id=? AND key=?',cid,'pos-expired-pending-0001'),undefined);
  run(`INSERT INTO idempotency_keys(company_id,key,route,request_hash,status,created_at)
    VALUES(?,?,'/api/pos/sales','old-hash','done',datetime('now','-49 hours'))`,cid,'old-idempotency-key-0001');
  cleanupIdempotencyKeys(Date.now(),true);
  assert.equal(get('SELECT id FROM idempotency_keys WHERE company_id=? AND key=?',cid,'old-idempotency-key-0001'),undefined);
  const inv=get('SELECT * FROM sales_docs WHERE id=?',invoiceId);assert.equal(inv.status,'closed');assert.equal(inv.paid,inv.total);assert.equal(get('SELECT quantity FROM items WHERE id=?',itemId).quantity,qty0-1);
  for(const e of all("SELECT id FROM journal_entries WHERE company_id=?",cid)){const z=get('SELECT SUM(debit) dr,SUM(credit) cr FROM journal_lines WHERE entry_id=?',e.id);assert.ok(Math.abs(z.dr-z.cr)<.01);}
  x=await request(`/pos/shifts/${shiftId}/cash-moves`,'POST',{type:'in',amount:50,reason:'Fondo'});assert.equal(x.status,201);
  x=await request(`/pos/shifts/${shiftId}/cash-moves`,'POST',{type:'out',amount:20,reason:'Retiro'});assert.equal(x.status,201);
  const line=get('SELECT id FROM sales_doc_lines WHERE doc_id=?',invoiceId);
  const returnPayload={invoice_id:invoiceId,shift_id:shiftId,lines:[{line_id:line.id,quantity:0.5}]};
  x=await request('/pos/returns','POST',returnPayload,token,{'idempotency-key':'pos-return-key-00001'});assert.equal(x.status,201,JSON.stringify(x.data));assert.equal(get('SELECT quantity FROM items WHERE id=?',itemId).quantity,qty0-0.5);
  const returnReplay=await request('/pos/returns','POST',returnPayload,token,{'idempotency-key':'pos-return-key-00001'});assert.equal(returnReplay.status,201);assert.equal(returnReplay.headers['Idempotent-Replay'],'true');assert.deepEqual(returnReplay.data,x.data);
  const afterReturn=get('SELECT status,paid,total FROM sales_docs WHERE id=?',invoiceId);assert.equal(afterReturn.status,'closed');assert.ok(Math.abs(afterReturn.paid-afterReturn.total)<0.01,'la factura no debe quedar con saldo negativo');
  const ticket=await request(`/pos/sales/${invoiceId}/ticket`);assert.equal(ticket.data.doc.status,'closed');assert.deepEqual({id:ticket.data.lines[0].id,item_id:ticket.data.lines[0].item_id,item_name:ticket.data.lines[0].item_name,returned_quantity:ticket.data.lines[0].returned_quantity},{id:line.id,item_id:itemId,item_name:item.name,returned_quantity:0.5});
  x=await request(`/pos/shifts/${shiftId}/close`,'POST',{counted_cash:68.5,notes:'cierre'});assert.equal(x.status,200);assert.equal(x.data.expected_cash,69.5);assert.equal(x.data.difference,-1);
  assert.equal((await request('/pos/sales','POST',{shift_id:shiftId,lines:[{item_id:itemId,quantity:1,price:950,tax_id:item.tax_id}],payments:[{method:'cash',amount:1121}]})).status,400);
  const cashier=insert('users',{company_id:cid,name:'Caja',email:'cashier@test.local',password_hash:'x',role:'cashier'});const ctoken='cashier-token';insert('sessions', { token: ctoken, token_hash: hashToken(ctoken), user_id:cashier});
  assert.equal((await request('/sales/invoice','GET',null,ctoken)).status,403);
  x=await request('/pos/registers','POST',{name:'Caja 2',cash_account_id:account});const reg2=x.data.id;
  x=await request('/pos/shifts','POST',{register_id:reg2,opening_amount:0});const adminShift=x.data.id;
  assert.equal((await request(`/pos/shifts/${adminShift}/close`,'POST',{counted_cash:0},ctoken)).status,403);
  assert.equal((await request(`/pos/shifts/${adminShift}/cash-moves`,'POST',{type:'out',amount:5,reason:'x'},ctoken)).status,403);
  const created=await request('/pos/contacts','POST',{name:'Cliente rápido',identification:'402-12345678',id_type:'Cédula'},ctoken);assert.equal(created.status,201);assert.equal(created.data.name,'Cliente rápido');
  const enriched=await request('/pos/contacts','POST',{name:'Empresa con datos',identification:'131793916',id_type:'RNC',address:'Av. Prueba 1',city:'Santo Domingo',phone:'809-555-0101'},ctoken);assert.equal(enriched.status,201);
  assert.deepEqual({...get('SELECT address,city,phone FROM contacts WHERE id=?',enriched.data.id)},{address:'Av. Prueba 1',city:'Santo Domingo',phone:'809-555-0101'});
  const filtered=await request('/pos/contacts?q=402-12345678','GET',null,ctoken);assert.equal(filtered.data[0].identification,'402-12345678');
});
