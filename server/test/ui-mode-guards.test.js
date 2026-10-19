import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-ui-guards-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
function request(url, method='GET', body, token) {
  return new Promise((resolve, reject) => {
    const bytes = body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body));
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type':'application/json', 'content-length':String(bytes.length), ...(token ? { authorization:`Bearer ${token}` } : {}) }, socket:{remoteAddress:'127.0.0.1'}, httpVersion:'1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode:200, headers:{}, setHeader(k,v){this.headers[k]=v;}, getHeader(k){return this.headers[k];}, removeHeader(k){delete this.headers[k];}, writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{});}, write(){}, end(chunk){try{resolve({status:this.statusCode,data:JSON.parse(String(chunk||'null'))});}catch(e){reject(e);}} });
    app.handle(req,res,(e)=>e&&reject(e));
  });
}
async function register(suffix, demo=true) {
  const r = await request('/auth/register','POST',{name:`Admin ${suffix}`,email:`guards-${suffix}@test.local`,password:'Strong-secret-123',company_name:`Empresa ${suffix}`,accept_terms:true,demo});
  assert.equal(r.status,201,JSON.stringify(r.data));
  return { ...r.data, token:r.data.token, cid:r.data.user.company_id };
}
function fingerprint(cid) {
  const counts=Object.fromEntries(['sales_docs','payments','items','contacts','inventory_movements','journal_entries','number_templates','taxes','bank_accounts'].map(t=>[t,get(`SELECT COUNT(*) n FROM ${t} WHERE company_id=?`,cid).n]));
  counts.sales_doc_lines=get('SELECT COUNT(*) n FROM sales_doc_lines l JOIN sales_docs d ON d.id=l.doc_id WHERE d.company_id=?',cid).n;
  counts.journal_lines=get('SELECT COUNT(*) n FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.company_id=?',cid).n;
  return { counts, company:get('SELECT regime,rnc FROM companies WHERE id=?',cid), sequences:all('SELECT id,prefix,next_number FROM number_templates WHERE company_id=? ORDER BY id',cid) };
}

test('modo visual: paridad fiscal, permisos, rutas avanzadas, actividad e invariantes', async (t) => {
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const a=await register('a'), b=await register('b');
  const itemA=get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'",a.cid);
  const contactA=get("SELECT * FROM contacts WHERE company_id=? AND is_client=1 AND name<>'Consumidor final' LIMIT 1",a.cid);
  const itemB=get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'",b.cid);
  const contactB=get("SELECT * FROM contacts WHERE company_id=? AND is_client=1 AND name<>'Consumidor final' LIMIT 1",b.cid);
  assert.ok(itemA?.tax_id && itemB?.tax_id);
  const fiscal=(cid)=>get("SELECT id,next_number FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B02'",cid);
  const nonfiscal=(cid)=>get("SELECT id,next_number FROM number_templates WHERE company_id=? AND doc_type='invoice' AND name='Factura sin comprobante fiscal'",cid);
  const create=async (co, contact, item, template)=>request('/sales/invoice','POST',{contact_id:contact.id,template_id:template.id,lines:[{item_id:item.id,quantity:2,price:item.price,discount_pct:0,tax_id:item.tax_id}]},co.token);
  const fA=fiscal(a.cid), fB=fiscal(b.cid);
  const invA=await create(a,contactA,itemA,fA); await request('/company/ui-mode','PUT',{mode:'simple'},b.token);
  const invB=await create(b,contactB,itemB,fB);
  assert.equal(invA.status,201,JSON.stringify(invA.data)); assert.equal(invB.status,201,JSON.stringify(invB.data));
  for (const key of ['subtotal','tax','total']) assert.ok(Math.abs(invA.data[key]-invB.data[key])<0.01,`${key} coincide`);
  assert.equal(invA.data.number.slice(0,3),'B02'); assert.equal(invB.data.number.slice(0,3),'B02');
  assert.equal(invA.data.is_fiscal,1); assert.equal(invB.data.is_fiscal,1);
  assert.equal(get('SELECT next_number FROM number_templates WHERE id=?',fA.id).next_number,fA.next_number+1);
  assert.equal(get('SELECT next_number FROM number_templates WHERE id=?',fB.id).next_number,fB.next_number+1);
  const nfA=nonfiscal(a.cid), nfB=nonfiscal(b.cid);
  const na=await create(a,contactA,itemA,nfA), nb=await create(b,contactB,itemB,nfB);
  for(const r of [na,nb]) { assert.equal(r.status,201,JSON.stringify(r.data)); assert.equal(r.data.is_fiscal,0); assert.match(r.data.number,/^FV-/); }
  assert.equal(get('SELECT next_number FROM number_templates WHERE id=?',nfA.id).next_number,nfA.next_number+1);
  assert.equal(get('SELECT next_number FROM number_templates WHERE id=?',nfB.id).next_number,nfB.next_number+1);

  const advanced = [
    ['/warehouses','POST',{name:'Almacén avanzado'}], ['/accounting/entries','POST',{description:'Prueba',lines:[{account_id:get('SELECT id FROM accounts WHERE company_id=? AND is_group=0 LIMIT 1',a.cid).id,debit:10},{account_id:get('SELECT id FROM accounts WHERE company_id=? AND is_group=0 AND id<>(SELECT MIN(id) FROM accounts WHERE company_id=? AND is_group=0) LIMIT 1',a.cid,a.cid).id,credit:10}]}],
    ['/price-lists','GET'],['/accounting/accounts','GET'],['/reports/summary','GET'],
  ];
  for (const [url,method,body] of advanced) {
    const before=(await request(url,method,body,a.token)).status;
    await request('/company/ui-mode','PUT',{mode:'simple'},a.token);
    const simple=(await request(url,method,body,a.token)).status;
    await request('/company/ui-mode','PUT',{mode:'advanced'},a.token);
    const after=(await request(url,method,body,a.token)).status;
    assert.equal(simple,before,`${method} ${url} en simple`); assert.equal(after,before,`${method} ${url} tras alternar`);
  }

  const profiles=all('SELECT id,name,permissions FROM role_profiles WHERE company_id=?',a.cid);
  const cashierProfile=profiles.find(x=>x.name==='Cajero');
  const cashierId=insert('users',{company_id:a.cid,name:'Cajero',email:'guards-cashier@test.local',password_hash:'x',role:'cashier',profile_id:cashierProfile.id});
  const cashierToken='guards-cashier-token'; insert('sessions',{token:cashierToken,token_hash:hashToken(cashierToken),user_id:cashierId});
  const readerProfile=insert('role_profiles',{company_id:a.cid,name:'Solo ventas lectura',permissions:JSON.stringify({sales:'read'}),is_system:0});
  const readerId=insert('users',{company_id:a.cid,name:'Lector',email:'guards-reader@test.local',password_hash:'x',role:'user',profile_id:readerProfile});
  const readerToken='guards-reader-token'; insert('sessions',{token:readerToken,token_hash:hashToken(readerToken),user_id:readerId});
  const permMatrix=async()=>({cashier:[(await request('/sales/invoice','GET',undefined,cashierToken)).status,(await request('/pos/registers','GET',undefined,cashierToken)).status,(await request('/company','GET',undefined,cashierToken)).status],reader:[(await request('/sales/invoice','GET',undefined,readerToken)).status,(await request('/sales/invoice','POST',{},readerToken)).status,(await request('/accounting/accounts','GET',undefined,readerToken)).status]});
  await request('/company/ui-mode','PUT',{mode:'simple'},a.token); const simplePerms=await permMatrix();
  await request('/company/ui-mode','PUT',{mode:'advanced'},a.token); assert.deepEqual(await permMatrix(),simplePerms);
  assert.deepEqual(simplePerms.cashier,[403,200,403]); assert.deepEqual(simplePerms.reader,[200,403,403]);
  const evCount=()=>get('SELECT COUNT(*) n FROM company_events WHERE company_id=? AND action=?',a.cid,'cambió_modo_interfaz').n;
  const beforeRejected=evCount(); assert.equal((await request('/company/ui-mode','PUT',{mode:'simple'},readerToken)).status,403); assert.equal((await request('/company/ui-mode','PUT',{mode:'bad'},a.token)).status,400); assert.equal(evCount(),beforeRejected);
  assert.equal((await request(`/company/ui-mode`,'PUT',{mode:'simple'},b.token)).status,200);
  const foreignRead=await request('/company','GET',undefined,a.token); assert.equal(foreignRead.data.id,a.cid); assert.notEqual(foreignRead.data.id,b.cid);
  assert.equal((await request(`/items/${itemA.id}`,'GET',undefined,b.token)).status,404);
  assert.equal((await request('/company/ui-mode','PUT',{mode:'advanced'},a.token)).status,200); assert.equal(get('SELECT ui_mode FROM companies WHERE id=?',b.cid).ui_mode,'simple');
  const events=all("SELECT company_id,actor_user_id,detail FROM company_events WHERE company_id=? AND action='cambió_modo_interfaz' ORDER BY id",a.cid);
  assert.ok(events.length>=4); for(const e of events){assert.equal(e.company_id,a.cid);assert.equal(e.actor_user_id,a.user.id);assert.deepEqual(Object.keys(JSON.parse(e.detail)),['ui_mode']);assert.doesNotMatch(e.detail,/password|token|rnc|email/i);}

  const fresh=await register('pending',false); assert.equal(get('SELECT ui_mode_pending FROM companies WHERE id=?',fresh.cid).ui_mode_pending,1);
  assert.equal((await request('/contacts','GET',undefined,fresh.token)).status,200);
  const snapshot=fingerprint(a.cid);
  for(const mode of ['simple','advanced','simple','advanced']) { assert.equal((await request('/company/ui-mode','PUT',{mode},a.token)).status,200); assert.deepEqual(fingerprint(a.cid),snapshot); }
});
