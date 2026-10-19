import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
const tempDir=mkdtempSync(path.join(tmpdir(),'devs-platform-panel-'));
process.env.DB_PATH=path.join(tempDir,'panel.db');process.env.PLATFORM_ADMIN_EMAILS='';
const {app}=await import('../src/index.js');const {get,all,run,insert}=await import('../src/db.js');const {hashToken}=await import('../src/lib.js');
function request(method,url,body,token){return new Promise((resolve,reject)=>{const payload=body?Buffer.from(JSON.stringify(body)):null;const req=Readable.from(payload?[payload]:[]);Object.assign(req,{method,url:`/api${url}`,headers:{...(payload?{'content-type':'application/json','content-length':String(payload.length)}:{}),...(token?{authorization:`Bearer ${token}`}:{})},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});const res=Object.create(app.response);Object.assign(res,{statusCode:200,headers:{},setHeader(n,v){this.headers[n]=v},getHeader(n){return this.headers[n]},removeHeader(n){delete this.headers[n]},writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{})},write(){},end(chunk){resolve({status:this.statusCode,headers:this.headers,data:(()=>{const text=String(chunk||'{}');try{return JSON.parse(text)}catch{return text}})()})}});app.handle(req,res,reject);});}
const register=async(email,name)=>request('POST','/auth/register',{name,email,password:'Strong-pass-22',company_name:name, accept_terms: true });
test('P3: panel comercial, pagos, estados, planes y privacidad',async t=>{
 t.after(()=>rmSync(tempDir,{recursive:true,force:true}));
 const a=await register('panel-root@example.test','Empresa panel');const b=await register('panel-b@example.test','Empresa B');assert.equal(a.status,201);assert.equal(b.status,201);
 const cid=a.data.user.company_id;
 // Simulamos una sesión de plataforma ya verificada; las pruebas P2 cubren el flujo TOTP completo.
 run('UPDATE users SET email=? WHERE id=?','panel-root@example.test',a.data.user.id);
 const denied=await request('GET','/platform/overview',undefined,a.data.token);assert.equal(denied.status,403);
 process.env.PLATFORM_ADMIN_EMAILS='panel-root@example.test';run('UPDATE sessions SET mfa_verified_at=? WHERE token_hash=?',new Date().toISOString(),hashToken(a.data.token));
 const admin=a.data.token, normal=b.data.token;
 assert.equal((await request('GET','/platform/overview',undefined,normal)).status,403);
 const unverified=await register('panel-no2fa@example.test','Sin 2FA');
 process.env.PLATFORM_ADMIN_EMAILS='panel-no2fa@example.test';assert.equal((await request('GET','/platform/overview',undefined,unverified.data.token)).status,403);process.env.PLATFORM_ADMIN_EMAILS='panel-root@example.test';
 run("UPDATE sessions SET created_at=datetime('now','-31 days') WHERE user_id<>?",a.data.user.id);
 const date=new Date().toISOString().slice(0,10);const contact=get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1',cid);
 insert('sales_docs',{company_id:cid,doc_type:'invoice',number:'NEGOCIO-P3-UNICO-92831',contact_id:contact.id,date,status:'open',total:18250,created_at:date});
 let overview=await request('GET','/platform/overview',undefined,admin);assert.equal(overview.status,200);assert.equal(overview.data.total_companies,3);assert.equal(overview.data.active_companies,1);assert.equal(overview.data.inactive_companies,2);assert.equal(overview.data.open_tickets,0);assert.equal(overview.data.expected_monthly_usd,0);assert.deepEqual(overview.data.by_plan.map(x=>[x.code,x.total]),[['free',3]]);assert.deepEqual(overview.data.by_status,[{status:'active',total:3}]);assert.equal(overview.data.new_by_month.length,12);assert.equal(overview.data.new_by_month.at(-1).total,3);
 const list=await request('GET','/platform/companies?page=1&limit=1&q=Empresa',undefined,admin);assert.equal(list.status,200);assert.equal(list.data.companies.length,1);assert.equal(list.data.total,2);const page2=await request('GET','/platform/companies?page=2&limit=1&q=Empresa',undefined,admin);assert.equal(page2.data.companies.length,1);assert.notEqual(page2.data.companies[0].id,list.data.companies[0].id);assert.equal((await request('GET','/platform/companies?plan=free&status=active',undefined,admin)).data.total,3);
 assert.equal((await request('GET',`/platform/companies/${cid}`,undefined,admin)).status,200);
 const plans=(await request('GET','/platform/plans',undefined,admin)).data;const custom=plans.find(x=>x.code==='basic');const advanced=plans.find(x=>x.code==='advanced');
 const change=await request('PUT',`/platform/companies/${cid}/subscription`,{plan_id:custom.id},admin);assert.equal(change.status,200);
 for(let i=0;i<1001;i++)insert('sales_docs',{company_id:cid,doc_type:'invoice',number:`EXCESO-P3-${i}`,contact_id:contact.id,date,status:'open',total:1,created_at:date});
 run("UPDATE subscriptions SET status='readonly',exceeded_at='2026-09-01T00:00:00.000Z',grace_until='2026-09-08T00:00:00.000Z' WHERE company_id=?",cid);
 const blocked=await request('POST','/sales/invoice',{date,contact_id:contact.id,lines:[]},admin);assert.equal(blocked.status,403);
 const pay=await request('POST',`/platform/companies/${cid}/payments`,{amount_usd:300,paid_at:date,reference:'REF-P3-01',plan_id:advanced.id},admin);assert.equal(pay.status,201);assert.equal(pay.data.subscription.status,'active');assert.ok(pay.data.subscription.paid_until);
 assert.equal((await request('POST','/sales/invoice',{date,contact_id:contact.id,lines:[]},admin)).status!==403,true);
 assert.equal((await request('PUT',`/platform/companies/${cid}/subscription`,{status:'suspended'},admin)).status,200);
 const writeBlocked=await request('POST','/contacts',{name:'No escribir'},admin);assert.equal(writeBlocked.status,403);
 await request('PUT',`/platform/companies/${cid}/subscription`,{status:'active'},admin);assert.notEqual((await request('POST','/contacts',{name:'Prueba de reactivación'},admin)).status,403);
 const updated=await request('PUT',`/platform/plans/${custom.id}`,{max_invoices:1200,max_amount:3500000,price_usd:30},admin);assert.equal(updated.status,200);
 assert.equal((await request('PUT',`/platform/plans/${custom.id}`,{max_amount:-1},admin)).status,400);assert.equal((await request('PUT',`/platform/plans/${plans.find(x=>x.code==='free').id}`,{max_amount:5000000},admin)).status,400);
 const payments=await request('GET','/platform/payments',undefined,admin);assert.equal(payments.status,200);assert.equal(payments.data.payments.length,1);
 const audit=await request('GET','/platform/audit',undefined,admin);for(const action of ['platform.subscription.updated','platform.payment.recorded','platform.plan.updated'])assert.ok(audit.data.entries.some(x=>x.action===action),action);
 const csv=await request('GET','/platform/companies.csv',undefined,admin);assert.equal(csv.status,200);
 // Validaciones: una fecha de gracia inválida nunca vencería; la fecha del pago también se valida.
 assert.equal((await request('PUT',`/platform/companies/${cid}/subscription`,{grace_until:'no-es-fecha'},admin)).status,400);
 assert.equal((await request('POST',`/platform/companies/${cid}/payments`,{amount_usd:10,paid_at:'ayer'},admin)).status,400);
 // Inyección de fórmulas: un nombre de empresa que empieza con «=» no debe ejecutarse al abrir el CSV en Excel.
 const hostile=await register('panel-hostil@example.test','=HYPERLINK("http://malo.example","clic")');assert.equal(hostile.status,201);
 const exported=(await request('GET','/platform/companies.csv',undefined,admin)).data;
 assert.match(exported,/"'=HYPERLINK/);assert.doesNotMatch(exported,/(^|,)"=HYPERLINK/m);
 // Verifica que la información de plataforma, en cada familia de rutas, no expone el marcador de negocio.
 const urls=['/platform/overview','/platform/companies','/platform/companies.csv','/platform/plans','/platform/payments','/platform/audit','/platform/support/tickets','/platform/backups',`/platform/companies/${cid}`];
 for(const url of urls){const result=await request('GET',url,undefined,admin);assert.ok([200].includes(result.status),`${url}: ${result.status}`);assert.doesNotMatch(JSON.stringify(result.data),/NEGOCIO-P3-UNICO-92831/);}
});
