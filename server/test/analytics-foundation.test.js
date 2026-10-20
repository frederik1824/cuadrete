import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir=mkdtempSync(path.join(tmpdir(),'analytics-foundation-'));
process.env.DB_PATH=path.join(dir,'test.db');
process.env.PLATFORM_ADMIN_EMAILS='root@analytics.test';
const { app }=await import('../src/index.js');
const { all,get,insert,run,seedCompany,ensureDefaults }=await import('../src/db.js');
const { recordActivity,touchActivity,isConfigured }=await import('../src/analytics/events.js');
const { backfillAll,backfillCompany }=await import('../src/analytics/backfill.js');
const { purgeCompany }=await import('../src/legal.js');
const { hashToken }=await import('../src/lib.js');
const request=(method,url,token)=>new Promise((resolve,reject)=>{
  const req=Readable.from([]); Object.assign(req,{method,url:`/api${url}`,headers:token?{authorization:`Bearer ${token}`}:{},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});
  const res=Object.create(app.response); Object.assign(res,{statusCode:200,setHeader(){},getHeader(){},removeHeader(){},writeHead(s){this.statusCode=s},write(){},end(chunk){resolve({status:this.statusCode,data:JSON.parse(String(chunk||'{}'))})}}); app.handle(req,res,reject);
});
function company(name,created){return insert('companies',{name,rnc:'123456789',email:`${name}@example.test`,created_at:created});}

test('analítica reconstruye hitos y agregados de forma idempotente, aislada y purgable',t=>{
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const a=company('Analítica A','2025-01-02T00:00:00.000Z'), b=company('Analítica B','2025-02-03T00:00:00.000Z');
  insert('number_templates',{company_id:a,name:'NCF A',doc_type:'invoice',prefix:'B01',is_fiscal:1,active:1});
  insert('items',{company_id:a,name:'Producto A',type:'product',created_at:'2025-01-05T00:00:00.000Z'});
  const contact=insert('contacts',{company_id:a,name:'Cliente A',is_client:1,created_at:'2025-01-04T00:00:00.000Z'});
  const invoice=insert('sales_docs',{company_id:a,doc_type:'invoice',contact_id:contact,date:'2025-01-08',created_at:'2025-01-08T00:00:00.000Z'});
  const account=insert('bank_accounts',{company_id:a,name:'Caja de prueba'});
  insert('payments',{company_id:a,direction:'in',contact_id:contact,account_id:account,date:'2025-01-09',created_at:'2025-01-09T00:00:00.000Z'});
  assert.ok(invoice); assert.equal(isConfigured(a),true); assert.equal(isConfigured(b),false);
  backfillCompany(a); const before=all('SELECT company_id,event_type,occurred_at FROM activity_events ORDER BY id');
  backfillCompany(a); const after=all('SELECT company_id,event_type,occurred_at FROM activity_events ORDER BY id');
  assert.deepEqual(after,before);
  assert.equal(get("SELECT occurred_at at FROM activity_events WHERE company_id=? AND event_type='registered'",a).at,'2025-01-02T00:00:00.000Z');
  assert.equal(get("SELECT occurred_at at FROM activity_events WHERE company_id=? AND event_type='first_sale'",a).at,'2025-01-08T00:00:00.000Z');
  assert.equal(get("SELECT occurred_at at FROM activity_events WHERE company_id=? AND event_type='first_payment'",a).at,'2025-01-09T00:00:00.000Z');
  assert.equal(get("SELECT occurred_at at FROM activity_events WHERE company_id=? AND event_type='configured'",a).at,'2025-01-04T00:00:00.000Z');
  assert.equal(get('SELECT COUNT(*) n FROM company_activity_daily WHERE company_id=?',b).n,0);
  assert.equal(get('SELECT company_id FROM company_health WHERE company_id=?',b),undefined,'backfill de A no crea ni cambia agregados de B');
  assert.equal(recordActivity(a,'probe',{dedupeKey:'same'}),true); recordActivity(a,'probe',{dedupeKey:'same'});
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND dedupe_key='same'",a).n,1);
  for(let i=0;i<4;i++) touchActivity(a,'sales',{significant:true,at:'2025-03-01T12:00:00Z'});
  const daily=get("SELECT ops_count,significant_ops FROM company_activity_daily WHERE company_id=? AND day='2025-03-01'",a);
  assert.equal(daily.ops_count,4); assert.equal(daily.significant_ops,4);
  assert.equal(recordActivity(a,'bad',{dedupeKey:'bad',meta:'{' }),false);
  const status=get('SELECT status FROM subscriptions WHERE company_id=?',a)?.status;
  const businessRows=get('SELECT COUNT(*) n FROM sales_docs WHERE company_id=?',a).n;
  assert.deepEqual(backfillAll(),{companies:2,events:5,days:3});
  assert.equal(get('SELECT status FROM subscriptions WHERE company_id=?',a)?.status,status);
  assert.equal(get('SELECT COUNT(*) n FROM sales_docs WHERE company_id=?',a).n,businessRows);
  run("UPDATE subscriptions SET status='canceled' WHERE company_id=?",a);
  purgeCompany(a,null,'test',{requireClosed:false});
  assert.equal(get('SELECT id FROM company_health WHERE company_id=?',a),undefined);
  assert.equal(get('SELECT id FROM activity_events WHERE company_id=?',a),undefined);
  assert.ok(get('SELECT id FROM companies WHERE id=?',b));

  const seeded=company('Empresa recién creada','2026-01-01T00:00:00.000Z');
  seedCompany(seeded); ensureDefaults(seeded);
  assert.equal(isConfigured(seeded),false,'los datos predeterminados de seedCompany no cuentan como adopción');
  backfillCompany(seeded);
  assert.equal(get("SELECT id FROM activity_events WHERE company_id=? AND event_type='configured'",seeded),undefined);

  const withoutCatalog=company('Sin catálogo','2026-01-02T00:00:00.000Z');
  assert.equal(isConfigured(withoutCatalog),false,'RNC sin catálogo propio');
  const noRnc=insert('companies',{name:'Sin RNC',created_at:'2026-01-03T00:00:00.000Z'});
  insert('items',{company_id:noRnc,name:'Producto propio'});
  assert.equal(isConfigured(noRnc),false,'catálogo sin RNC');
  const withItem=company('Con producto','2026-01-04T00:00:00.000Z');
  insert('items',{company_id:withItem,name:'Producto propio',created_at:'2026-01-05T00:00:00.000Z'});
  assert.equal(isConfigured(withItem),true,'RNC y producto propio');
  const withOnlyDefault=company('Solo consumidor final','2026-01-06T00:00:00.000Z');
  seedCompany(withOnlyDefault);
  assert.equal(isConfigured(withOnlyDefault),false,'Consumidor final predeterminado no cuenta como cliente propio');
  const withCustomer=company('Con cliente propio','2026-01-07T00:00:00.000Z');
  insert('contacts',{company_id:withCustomer,name:'Cliente propio',is_client:1,created_at:'2026-01-08T00:00:00.000Z'});
  assert.equal(isConfigured(withCustomer),true,'RNC y cliente propio');
});

test('rutas analytics niegan acceso a usuario de empresa',async t=>{
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const login=insert('users',{company_id:insert('companies',{name:'Usuario de prueba'}),name:'Usuario',email:'member@analytics.test',password_hash:'unused',role:'admin'});
  const token='plain-token-analytics'; insert('sessions',{token:hashToken(token),token_hash:hashToken(token),user_id:login});
  const response=await request('GET','/platform/analytics/status',token);
  assert.equal(response.status,403);
  const platformCompany=insert('companies',{name:'Plataforma'});
  const platformUser=insert('users',{company_id:platformCompany,name:'Root',email:'root@analytics.test',password_hash:'unused',role:'admin'});
  const noMfaToken='platform-without-mfa';
  insert('sessions',{token:hashToken(noMfaToken),token_hash:hashToken(noMfaToken),user_id:platformUser});
  assert.equal((await request('GET','/platform/analytics/status',noMfaToken)).status,403);
});
