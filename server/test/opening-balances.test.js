import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
const dir = mkdtempSync(path.join(tmpdir(), 'nm1-opening-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { app } = await import('../src/index.js');
const { get, all, insert, run, db } = await import('../src/db.js');
const { balances, rebuildLedger, ensureLedger } = await import('../src/ledger.js');
const { getUsage } = await import('../src/subscription.js');
const { dgii_606Rows, dgii_607Rows, receivablesRows, payablesRows } = await import('../src/reports/heavy-queries.js');
const { syncInvoicePoints } = await import('../src/loyalty-ledger.js');
function request(token, method, url, body, key) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1', headers: {
      authorization: `Bearer ${token}`, ...(key ? { 'idempotency-key': key } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) } });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k,v) { this.headers[k]=v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s) { this.statusCode=s; }, write() {}, end(chunk) {
      this.emit('finish'); const raw=String(chunk || ''); let data; try { data=JSON.parse(raw); } catch { data=raw; } resolve({ status:this.statusCode, data });
    } });
    app.handle(req,res,error => error && reject(error));
  });
}
const root='/opening-balances/batches';
let seq=0;
const line = (contact_id, overrides={}) => ({ contact_id, source_doc_type:'factura', source_reference:`LEGACY-${++seq}`, source_date:'2026-01-01', due_date:'2026-02-01', original_amount:200, balance:100.01, ...overrides });
async function draft(token, kind, lines, extra={}) {
  const r=await request(token,'POST',root,{ kind,cut_off_date:'2026-02-01',...extra });
  assert.equal(r.status,201,JSON.stringify(r.data));
  if (lines) assert.equal((await request(token,'PUT',`${root}/${r.data.id}/lines`,{lines})).status,200);
  return r.data.id;
}
async function confirm(token,id,key) { return request(token,'POST',`${root}/${id}/confirm`,{},key); }
function journal(cid, ref, id) {
  return all(`SELECT a.code,l.debit,l.credit,l.contact_id FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id WHERE e.company_id=? AND e.ref_type=? AND e.ref_id=? ORDER BY a.code`,cid,ref,id).map(r=>({...r}));
}

test('saldos iniciales: contabilidad, API, exclusiones, validación y aislamiento',async t=>{
  t.after(()=>{ db.close(); rmSync(dir,{recursive:true,force:true}); });
  const register=async suffix=>{
    const r=await request('', 'POST','/auth/register',{name:'Admin',email:`nm1-${suffix}@test.local`,password:'Strong-secret-123',company_name:`NM1 ${suffix}`,accept_terms:true});
    assert.equal(r.status,201,JSON.stringify(r.data));return r.data;
  };
  const a=await register('a'), b=await register('b'), cid=a.user.company_id;
  ensureLedger(cid);ensureLedger(b.user.company_id);
  const client=insert('contacts',{company_id:cid,name:'Apertura cliente',is_client:1,is_provider:0});
  const provider=insert('contacts',{company_id:cid,name:'Apertura proveedor',is_client:0,is_provider:1});
  const foreign=insert('contacts',{company_id:b.user.company_id,name:'Privado B',is_client:1});
  const bank=get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1',cid).id;
  let receivableId, invoiceId;
  await t.test('clientes y proveedores: asientos exactos, exclusiones y cartera',async()=>{
    for (const [kind,contact,table,ref,control] of [['receivable',client,'sales_docs','sales','1102'],['payable',provider,'purchase_docs','purchase','2101']]) {
      const beforeUsage=getUsage(cid,{start:'2020-01-01'}), beforeInventory=get('SELECT COUNT(*) n FROM inventory_movements WHERE company_id=?',cid).n;
      const id=await draft(a.token,kind,[line(contact),line(contact,{balance:50.02})]);
      const preview=await request(a.token,'POST',`${root}/${id}/preview`,{});
      assert.equal(preview.status,200,JSON.stringify(preview.data));assert.equal(preview.data.valid,true);assert.equal(preview.data.totals.total,150.03);
      assert.equal(get(`SELECT COUNT(*) n FROM ${table} WHERE opening_batch_id=?`,id).n,0);
      assert.equal((await confirm(a.token,id,'confirm-key-0000'+kind)).status,200);
      const docs=all(`SELECT * FROM ${table} WHERE opening_batch_id=? ORDER BY id`,id);
      assert.equal(docs.length,2);
      for (const d of docs) {
        assert.equal(d.date,'2026-02-01');assert.equal(d.template_id,null);assert.equal(d.tax,0);
        const dr=kind==='receivable';
        assert.deepEqual(journal(cid,ref,d.id),[
          {code:control,debit:dr?d.total:0,credit:dr?0:d.total,contact_id:contact},
          {code:'3103',debit:dr?0:d.total,credit:dr?d.total:0,contact_id:null},
        ]);
      }
      assert.deepEqual(getUsage(cid,{start:'2020-01-01'}),beforeUsage);
      assert.equal(get('SELECT COUNT(*) n FROM inventory_movements WHERE company_id=?',cid).n,beforeInventory);
      for (const acc of balances(cid).filter(x=>['income','expense','cost'].includes(x.type)||['itbis_paid','itbis_payable'].includes(x.system_key))) assert.equal(acc.balance,0);
      const reader={get,iterate:(sql,...args)=>all(sql,...args)};
      const aged = [...(kind === 'receivable' ? receivablesRows : payablesRows)(reader, { cid, t: '2026-03-01', paged: false }).rows];
      assert.equal(aged.length, 2); assert.ok(aged.every(d => d.days_overdue === 28));
      assert.equal([...dgii_606Rows(reader,{cid,from:'2026-01-01',to:'2026-12-31'}).rows].length,0);
      assert.equal([...dgii_607Rows(reader,{cid,from:'2026-01-01',to:'2026-12-31'}).rows].length,0);
      for (const report of ['606', '607']) {
        const exported = await request(a.token, 'GET', `/reports/fiscal/${report}/export?period=202602`);
        assert.equal(exported.status, 200); assert.ok(!String(exported.data).includes(docs[0].number));
      }
      for(const route of ['sales-general','sales-by-client','sales-by-item','sales-by-seller','purchases-general']) {
        const r=await request(a.token,'GET',`/reports/${route}?from=2026-01-01&to=2026-12-31`);
        assert.equal(r.status,200,JSON.stringify(r.data));assert.deepEqual(r.data,[]);
      }
      const summary=await request(a.token,'GET','/reports/summary?from=2026-01-01&to=2026-12-31');
      assert.equal(summary.status,200);assert.equal(summary.data.salesTotal,0);
      assert.equal(summary.data[kind==='receivable'?'receivable':'payable'].total,150.03);
      if(kind==='receivable') {
        receivableId=id;invoiceId=docs[0].id;
        const statement=await request(a.token,'GET',`/reports/customer-statement?contact_id=${client}&from=2026-01-01&to=2026-12-31`);
        assert.equal(statement.status,200);assert.ok(JSON.stringify(statement.data).includes(docs[0].number));
        syncInvoicePoints(cid,docs[0].id,a.user.id);
        assert.equal(get('SELECT COUNT(*) n FROM loyalty_transactions WHERE company_id=? AND doc_id=?',cid,docs[0].id).n,0);
      }
    }
  });
  await t.test('idempotencia y contenido duplicado',async()=>{
    const first=await confirm(a.token,receivableId,'confirm-key-0000receivable');assert.equal(first.status,200);
    assert.equal(get('SELECT COUNT(*) n FROM sales_docs WHERE opening_batch_id=?',receivableId).n,2);
    const rows=JSON.parse(get('SELECT draft_lines_json FROM opening_balance_batches WHERE id=?',receivableId).draft_lines_json);
    const duplicate=await draft(a.token,'receivable',rows);
    assert.equal((await confirm(a.token,duplicate)).status,409);
    run("UPDATE opening_balance_batches SET status='reversed' WHERE id=?",duplicate);
  });
  await t.test('bloqueos ordinarios',async()=>{
    for (const [method,suffix] of [['PUT',''],['POST','/void'],['DELETE','']])
      assert.equal((await request(a.token,method,`/sales/invoice/${invoiceId}${suffix}`,{})).status,409);
    assert.equal((await request(a.token,'POST','/sales/credit_note',{related_id:invoiceId,contact_id:client,date:'2026-02-02',lines:[]})).status,409);
  });
  await t.test('cobro parcial y total existentes; reverso bloqueado',async()=>{
    for(const amount of [40,60.01]) {
      const r=await request(a.token,'POST','/payments/in',{contact_id:client,account_id:bank,date:'2026-02-02',amount,allocations:[{doc_id:invoiceId,amount}]});
      assert.equal(r.status,201,JSON.stringify(r.data));
      const entry=journal(cid,'payment',r.data.id);assert.equal(entry.find(l=>l.code==='1102').credit,amount);
      assert.equal(entry.reduce((s,l)=>s+l.debit,0),amount);
    }
    assert.equal(get('SELECT paid FROM sales_docs WHERE id=?',invoiceId).paid,100.01);
    assert.equal((await request(a.token,'POST',`${root}/${receivableId}/reverse`,{reason:'Prueba'})).status,409);
  });
  await t.test('ajustes simétricos y límite de saldo',async()=>{
    for(const [kind,contact,table,ref] of [['receivable',client,'sales_docs','sales'],['payable',provider,'purchase_docs','purchase']]) {
      const id=await draft(a.token,kind,[line(contact)]);assert.equal((await confirm(a.token,id)).status,200);
      const doc=get(`SELECT * FROM ${table} WHERE opening_batch_id=?`,id);
      const url=`${root}/${id}/documents/${doc.id}/adjust`;
      assert.equal((await request(a.token,'POST',url,{amount:101,reason:'Corrección',date:'2026-02-03'})).status,400);
      const adjusted=await request(a.token,'POST',url,{amount:20.01,reason:'Corrección',date:'2026-02-03'});
      assert.equal(adjusted.status,201,JSON.stringify(adjusted.data));
      assert.equal(get(`SELECT paid FROM ${table} WHERE id=?`,doc.id).paid,20.01);
      const inverse=journal(cid,ref,adjusted.data.id), original=journal(cid,ref,doc.id);
      for(let i=0;i<inverse.length;i++){assert.equal(inverse[i].debit,original[i].credit?20.01:0);assert.equal(inverse[i].credit,original[i].debit?20.01:0);}
      assert.equal((await request(a.token,'POST',`${root}/${id}/reverse`,{reason:'Prueba'})).status,409);
    }
  });
  await t.test('proveedores: bloqueos, pagos y anticipos existentes', async()=>{
    for (const advance of [false, true]) {
      const id=await draft(a.token,'payable',[line(provider)]); assert.equal((await confirm(a.token,id)).status,200);
      const doc=get('SELECT * FROM purchase_docs WHERE opening_batch_id=?',id);
      for (const [method,suffix] of [['PUT',''],['POST','/void'],['DELETE','']])
        assert.equal((await request(a.token,method,`/purchases/bill/${doc.id}${suffix}`,{})).status,409);
      assert.equal((await request(a.token,'POST','/purchases/debit_note',{related_id:doc.id})).status,409);
      const payment=await request(a.token,'POST','/payments/out',{contact_id:provider,account_id:bank,date:'2026-02-02',amount:10,
        ...(advance ? {advance:true} : {allocations:[{doc_id:doc.id,amount:10}]})});
      assert.equal(payment.status,201,JSON.stringify(payment.data));
      if(advance) {
        const applied=await request(a.token,'POST',`/advances/out/${payment.data.id}/apply`,{date:'2026-02-02',allocations:[{doc_id:doc.id,amount:10}]});
        assert.equal(applied.status,201,JSON.stringify(applied.data));
      } else assert.equal(journal(cid,'payment',payment.data.id).find(l=>l.code==='2101').debit,10);
      assert.equal(get('SELECT paid FROM purchase_docs WHERE id=?',doc.id).paid,10);
      assert.equal((await request(a.token,'POST',`${root}/${id}/reverse`,{reason:'Prueba'})).status,409);
    }
  });
  await t.test('reverso sin aplicaciones y periodo cerrado',async()=>{
    const id=await draft(a.token,'receivable',[line(client)]);assert.equal((await confirm(a.token,id)).status,200);
    const doc=get('SELECT id FROM sales_docs WHERE opening_batch_id=?',id);
    insert('closing_periods',{company_id:cid,year:2026,month:2,status:'closed'});
    assert.equal((await request(a.token,'POST',`${root}/${id}/reverse`,{reason:'Reverso'})).status,409);
    run("UPDATE closing_periods SET status='open' WHERE company_id=? AND year=2026 AND month=2",cid);
    assert.equal((await request(a.token,'POST',`${root}/${id}/reverse`,{reason:'Reverso'})).status,200);
    assert.equal(get('SELECT status FROM sales_docs WHERE id=?',doc.id).status,'void');assert.deepEqual(journal(cid,'sales',doc.id),[]);
  });
  await t.test('validaciones de líneas y cuentas',async()=>{
    const id=await draft(a.token,'receivable');
    const empty=await request(a.token,'POST',`${root}/${id}/preview`,{});
    assert.equal(empty.status,200); assert.equal(empty.data.valid,false);
    const inactive=insert('contacts',{company_id:cid,name:'Inactivo',is_client:1,active:0});
    for(const override of [{balance:0},{balance:201},{original_amount:0},{source_date:'2026-02-02'},{source_date:'2026-02-30'},{due_date:'2025-01-01'},{due_date:'no'},{source_reference:''},{contact_id:inactive},{contact_id:provider},{source_exchange_rate:-1},{balance:1e10}]) {
      await request(a.token,'PUT',`${root}/${id}/lines`,{lines:[line(client,override)]});
      const r=await request(a.token,'POST',`${root}/${id}/preview`,{});assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.valid,false,JSON.stringify(override));assert.ok(r.data.errors[0].field);
      assert.equal((await confirm(a.token,id)).status,400);
    }
    const duplicate=line(client);await request(a.token,'PUT',`${root}/${id}/lines`,{lines:[duplicate,duplicate]});
    assert.equal((await request(a.token,'POST',`${root}/${id}/preview`,{})).data.valid,false);
    assert.equal((await request(a.token,'PUT',`${root}/${id}/lines`,{lines:Array(5001).fill(duplicate)})).status,400);
    for(const options of [{kind:'bad'},{cut_off_date:'no'},{control_account_id:get("SELECT id FROM accounts WHERE company_id=? AND system_key='opening'",cid).id},{counter_account_id:get("SELECT id FROM accounts WHERE company_id=? AND system_key='sales'",cid).id}])
      assert.equal((await request(a.token,'POST',root,{kind:'receivable',cut_off_date:'2026-02-01',...options})).status,400);
    const control=get("SELECT * FROM accounts WHERE company_id=? AND system_key='receivable'",cid);
    const child=insert('accounts',{company_id:cid,code:'110201',name:'Hija',type:'asset',parent_id:control.id});
    assert.equal((await request(a.token,'POST',root,{kind:'receivable',cut_off_date:'2026-02-01',control_account_id:child})).status,400);
    run("UPDATE closing_periods SET status='closed' WHERE company_id=? AND year=2026 AND month=2",cid);
    assert.equal((await request(a.token,'POST',root,{kind:'receivable',cut_off_date:'2026-02-01'})).status,409);
    run("UPDATE closing_periods SET status='open' WHERE company_id=? AND year=2026 AND month=2",cid);
  });
  await t.test('aislamiento de lotes, contactos y cuentas',async()=>{
    for(const [method,suffix,body] of [['GET','',undefined],['POST','/confirm',{}],['POST','/reverse',{reason:'Intruso'}],['POST',`/documents/${invoiceId}/adjust`,{amount:1,date:'2026-02-02',reason:'Intruso'}]])
      assert.equal((await request(b.token,method,`${root}/${receivableId}${suffix}`,body)).status,404);
    assert.deepEqual((await request(b.token,'GET',root)).data,[]);
    const id=await draft(a.token,'receivable',[line(foreign)]);assert.equal((await confirm(a.token,id)).status,404);
    for(const field of ['counter_account_id','control_account_id']) {
      const foreignAccount=get('SELECT id FROM accounts WHERE company_id=? LIMIT 1',b.user.company_id).id;
      assert.equal((await request(a.token,'POST',root,{kind:'receivable',cut_off_date:'2026-02-01',[field]:foreignAccount})).status,404);
    }
  });
  await t.test('rebuildLedger conserva cuenta, débito, crédito y contacto',()=>{
    const snapshot=()=>all(`SELECT e.ref_type,e.ref_id,l.account_id,l.debit,l.credit,l.contact_id FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.company_id=? ORDER BY e.ref_type,e.ref_id,l.account_id,l.debit,l.credit`,cid).map(r=>({...r}));
    const before=snapshot();rebuildLedger(cid);assert.deepEqual(snapshot(),before);
  });
  await t.test('no administrador con accounting:write recibe 403',async()=>{
    run("UPDATE users SET role='user' WHERE id=?",a.user.id);
    assert.equal((await request(a.token,'GET',root)).status,403);
    assert.equal((await request(a.token,'POST',root,{kind:'receivable',cut_off_date:'2026-02-01'})).status,403);
  });
});
