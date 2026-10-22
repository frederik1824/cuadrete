import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { reconcile } from '../src/reconcile.js';
const dir = mkdtempSync(path.join(tmpdir(), 'payments-integrity-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, db } = await import('../src/db.js');
let token, cid, client, bank;
function request(url, method='GET', body, extraHeaders={}) { return new Promise(resolve => {
  const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0); const req = Readable.from(bytes.length ? [bytes] : []);
  Object.assign(req, { method, url:`/api${url}`, headers:{'content-type':'application/json','content-length':String(bytes.length),...(token?{authorization:`Bearer ${token}`}:{}) ,...extraHeaders}, socket:{remoteAddress:'127.0.0.1'}, httpVersion:'1.1' });
  const res=Object.create(app.response); Object.assign(res,{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v},getHeader(k){return this.headers[k]},removeHeader(k){delete this.headers[k]},writeHead(s){this.statusCode=s},write(){},end(c){this.emit('finish');let data={};try{data=JSON.parse(String(c||'{}'))}catch{} resolve({status:this.statusCode,data,headers:this.headers})}}); app.handle(req,res,()=>{});
}); }
test('pagos acumulan asignaciones por documento; anticipos validan cada aplicación', async t => {
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const reg=await request('/auth/register','POST',{name:'Test',email:'pay-int@test.local',password:'secret12',company_name:'Payments',accept_terms:true,demo:true});
 token=reg.data.token; cid=reg.data.user.company_id; client=get("SELECT id FROM contacts WHERE company_id=? AND is_client=1 AND name NOT LIKE 'Consumidor%' ORDER BY id LIMIT 1",cid).id; bank=get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1',cid).id;
 const idemInvoiceBody={contact_id:client,lines:[{description:'Factura idempotente',quantity:1,price:23}]};
 let idemInvoice=await request('/sales/invoice','POST',idemInvoiceBody,{'idempotency-key':'sale-route-key-000001'});
 const idemInvoiceReplay=await request('/sales/invoice','POST',idemInvoiceBody,{'idempotency-key':'sale-route-key-000001'});
 assert.equal(idemInvoice.status,201);assert.equal(idemInvoiceReplay.status,201);assert.equal(idemInvoiceReplay.headers['Idempotent-Replay'],'true');assert.deepEqual(idemInvoiceReplay.data,idemInvoice.data);
 const idemBillBody={contact_id:get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 ORDER BY id LIMIT 1',cid).id,lines:[{item_id:get("SELECT id FROM items WHERE company_id=? AND type='product' ORDER BY id LIMIT 1",cid).id,description:'Compra idempotente',quantity:1,price:17}]};
 const idemBill=await request('/purchases/bill','POST',idemBillBody,{'idempotency-key':'purchase-route-key-001'});
 const idemBillReplay=await request('/purchases/bill','POST',idemBillBody,{'idempotency-key':'purchase-route-key-001'});
 assert.equal(idemBill.status,201);assert.equal(idemBillReplay.status,201);assert.equal(idemBillReplay.headers['Idempotent-Replay'],'true');assert.deepEqual(idemBillReplay.data,idemBill.data);
 const idemPaymentBody={account_id:bank,contact_id:client,allocations:[{doc_id:idemInvoice.data.id,amount:23}]};
 const idemPayment=await request('/payments/in','POST',idemPaymentBody,{'idempotency-key':'payment-route-key-001'});
 const idemPaymentReplay=await request('/payments/in','POST',idemPaymentBody,{'idempotency-key':'payment-route-key-001'});
 assert.equal(idemPayment.status,201);assert.equal(idemPaymentReplay.status,201);assert.equal(idemPaymentReplay.headers['Idempotent-Replay'],'true');assert.deepEqual(idemPaymentReplay.data,idemPayment.data);
 const concurrentBody={contact_id:client,lines:[{description:'Factura concurrente',quantity:1,price:31}]};
 const beforeConcurrent=all("SELECT id FROM sales_docs WHERE company_id=? AND doc_type='invoice'",cid).length;
 const concurrent=await Promise.all([
  request('/sales/invoice','POST',concurrentBody,{'idempotency-key':'concurrent-sale-key-01'}),
  request('/sales/invoice','POST',concurrentBody,{'idempotency-key':'concurrent-sale-key-01'}),
 ]);
 assert.ok(concurrent.every(x=>x.status===201||x.status===409));
 assert.equal(all("SELECT id FROM sales_docs WHERE company_id=? AND doc_type='invoice'",cid).length,beforeConcurrent+1);
 const correctedKey='validation-retry-key-01';
 assert.equal((await request('/sales/invoice','POST',{contact_id:0,lines:[]},{'idempotency-key':correctedKey})).status,400);
 assert.equal((await request('/sales/invoice','POST',{contact_id:client,lines:[{description:'Factura corregida',quantity:1,price:29}]},{'idempotency-key':correctedKey})).status,201);
 const invoice=async price=>(await request('/sales/invoice','POST',{contact_id:client,lines:[{description:'Servicio',quantity:1,price}]})).data;
 let d=await invoice(100); let r=await request('/payments/in','POST',{account_id:bank,contact_id:client,allocations:[{doc_id:d.id,amount:100},{doc_id:d.id,amount:100}]}); assert.equal(r.status,400); assert.equal(all('SELECT id FROM payments WHERE company_id=?',cid).length,1); assert.equal(get('SELECT paid FROM sales_docs WHERE id=?',d.id).paid,0);
 d=await invoice(100); r=await request('/payments/in','POST',{account_id:bank,contact_id:client,allocations:[{doc_id:d.id,amount:40},{doc_id:d.id,amount:60}]}); assert.equal(r.status,201); assert.equal(get('SELECT paid FROM sales_docs WHERE id=?',d.id).paid,100); assert.equal(get('SELECT status FROM sales_docs WHERE id=?',d.id).status,'closed');
 const d2=await invoice(100); const d3=await invoice(100); r=await request('/payments/in','POST',{account_id:bank,contact_id:client,allocations:[{doc_id:d2.id,amount:100},{doc_id:d3.id,amount:100}]}); assert.equal(r.status,201);
 const provider=get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 ORDER BY id LIMIT 1',cid).id;
 const item=get("SELECT id FROM items WHERE company_id=? AND type='product' ORDER BY id LIMIT 1",cid).id;
 const bill=await request('/purchases/bill','POST',{contact_id:provider,lines:[{item_id:item,description:'Compra',quantity:1,price:100}]});
 assert.equal(bill.status,201,JSON.stringify(bill.data));
 r=await request('/payments/out','POST',{account_id:bank,contact_id:provider,allocations:[{doc_id:bill.data.id,amount:60},{doc_id:bill.data.id,amount:60}]}); assert.equal(r.status,400);
 const adv=await request('/payments/in','POST',{account_id:bank,contact_id:client,advance:true,amount:100}); assert.equal(adv.status,201);
 const open=await invoice(100);
 r=await request(`/advances/in/${adv.data.id}/apply`,'POST',{allocations:[{doc_id:open.id,amount:60},{doc_id:open.id,amount:60}]}); assert.equal(r.status,400);
 r=await request(`/advances/in/${adv.data.id}/apply`,'POST',{allocations:[{doc_id:open.id,amount:50}]}); assert.equal(r.status,201);
});
test('reembolsos respetan el monto de la nota y recalculan la factura al anular', async t => {
 t.after(()=>{});
 const reg=await request('/auth/register','POST',{name:'Test2',email:'refund-int@test.local',password:'secret12',company_name:'Refunds',accept_terms:true,demo:true});
 const oldToken=token, oldCid=cid, oldClient=client, oldBank=bank; token=reg.data.token; cid=reg.data.user.company_id; client=get("SELECT id FROM contacts WHERE company_id=? AND is_client=1 AND name NOT LIKE 'Consumidor%' ORDER BY id LIMIT 1",cid).id; bank=get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1',cid).id;
 const inv=(await request('/sales/invoice','POST',{contact_id:client,lines:[{description:'Srv',quantity:1,price:100}]})).data;
 await request('/payments/in','POST',{account_id:bank,contact_id:client,allocations:[{doc_id:inv.id,amount:100}]});
 const cn=(await request('/sales/credit_note','POST',{contact_id:client,related_id:inv.id,lines:[{description:'Dev',quantity:1,price:10}],pos_refund:true})).data;
 let r=await request('/payments/out','POST',{account_id:bank,contact_id:client,allocations:[{refund_doc_id:cn.id,amount:5000}]}); assert.equal(r.status,400);
 r=await request('/payments/out','POST',{account_id:bank,contact_id:client,allocations:[{refund_doc_id:cn.id,amount:10}]}); assert.equal(r.status,201); assert.equal(get('SELECT paid FROM sales_docs WHERE id=? AND company_id=?',inv.id,cid).paid,100); assert.equal(reconcile(db).checks.find(c=>c.id==='sales_paid_vs_applications').count,0);
 await request(`/payments/out/${r.data.id}/void`,'POST',{}); assert.equal(get('SELECT paid FROM sales_docs WHERE id=? AND company_id=?',inv.id,cid).paid,110);
 token=oldToken; cid=oldCid; client=oldClient; bank=oldBank;
});
