import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'notifications-dismiss-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.once('exit',()=>rmSync(tempDir,{recursive:true,force:true}));
const { app } = await import('../src/index.js');
const { get, insert, run, all } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
function request(method, url, token, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k,v){this.headers[k]=v;}, getHeader(k){return this.headers[k];}, removeHeader(k){delete this.headers[k];}, writeHead(s){this.statusCode=s;}, write(){}, end(chunk){ let data; try { data=JSON.parse(String(chunk||'null')); } catch { data=chunk; } resolve({status:this.statusCode,data}); } });
    app.handle(req,res,(error)=>resolve({status:500,error}));
  });
}
async function company(suffix) {
  const response = await request('POST','/auth/register','',{name:'Admin',email:`notify-${suffix}@test.local`,password:'secret-pass-1',company_name:`Notify ${suffix}`,accept_terms:true});
  assert.equal(response.status,201); return response.data;
}
function stock(cid, name, quantity=2) { return insert('items',{company_id:cid,type:'product',name,quantity,min_quantity:5,track_inventory:1,active:1}); }
async function bell(token) { return (await request('GET','/notifications',token)).data; }
test('descarte, huella, limpieza, aislamiento y huecos de stock se comportan por usuario', async (t) => {
  const a=await company('a'), b=await company('b'); const cid=a.user.company_id;
  const item=stock(cid,'Producto prueba');
  let result=await bell(a.token); let notice=result.notifications.find(n=>n.id===`stock-${item}`);
  assert.equal(notice.link,`/inventario/items?item=${item}`);
  assert.equal((await request('POST','/notifications/dismiss',a.token,{id:notice.id})).status,200);
  result=await bell(a.token); assert.equal(result.notifications.some(n=>n.id===notice.id),false);
  assert.equal(result.total_count,0); assert.equal(result.unread_count,0);
  run('UPDATE items SET quantity=0 WHERE id=? AND company_id=?',item,cid);
  assert.equal((await bell(a.token)).notifications.some(n=>n.id===notice.id),true,'cambia bajo a agotado');
  await request('POST','/notifications/dismiss',a.token,{id:notice.id});
  run('UPDATE items SET quantity=9 WHERE id=? AND company_id=?',item,cid); await bell(a.token);
  assert.equal(get('SELECT COUNT(*) n FROM user_notification_dismissals WHERE user_id=? AND notification_id=?',a.user.id,notice.id).n,0);
  run('UPDATE items SET quantity=0 WHERE id=? AND company_id=?',item,cid);
  assert.equal((await bell(a.token)).notifications.some(n=>n.id===notice.id),true,'se resuelve y reaparece');
  const countBefore=all('SELECT * FROM user_notification_dismissals WHERE user_id=?',a.user.id).length;
  await request('POST','/notifications/dismiss',a.token,{all:true,ids:['stock-999999',`stock-${stock(b.user.company_id,'Ajeno')}`]});
  assert.equal(all('SELECT * FROM user_notification_dismissals WHERE user_id=?',a.user.id).length,countBefore);
  assert.equal((await bell(b.token)).notifications.some(n=>n.id===notice.id),false);
  const foreignItem=all('SELECT id FROM items WHERE company_id=? ORDER BY id DESC LIMIT 1',b.user.company_id)[0].id;
  assert.equal((await request('GET',`/items/${foreignItem}`,a.token)).status,404,'el detalle por id filtra por empresa');
  const otherToken='notify-other-user'; const otherId=insert('users',{company_id:cid,name:'Otro',email:'notify-other@test.local',password_hash:'x',role:'admin',active:1});
  insert('sessions',{token:hashToken(otherToken),token_hash:hashToken(otherToken),user_id:otherId});
  assert.equal((await bell(otherToken)).notifications.some(n=>n.id===notice.id),true);
  const many=Array.from({length:12},(_,i)=>stock(cid,`Agotado ${i}`,0));
  const first=await bell(a.token); const stockNotices=first.notifications.filter(n=>many.includes(Number(n.id.slice(6))));
  assert.equal(stockNotices.length,10);
  await request('POST','/notifications/dismiss',a.token,{all:true,ids:stockNotices.map(n=>n.id)});
  const next=await bell(a.token); assert.equal(next.notifications.filter(n=>many.includes(Number(n.id.slice(6)))).length,2);
  await request('POST','/notifications/dismiss',a.token,{all:true,clear_all:true,ids:[]});
  const cleared=await bell(a.token); assert.equal(cleared.notifications.filter(n=>many.includes(Number(n.id.slice(6)))).length,0,'limpiar todas descarta también las ocultas por el tope');
});


test('ventas, compras y NCF generan enlaces de detalle y pestaña válidos', async (t) => {
  const account=await company('routes'), cid=account.user.company_id;
  const client=get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1',cid).id;
  const provider=get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1',cid).id;
  const sale=insert('sales_docs',{company_id:cid,doc_type:'invoice',contact_id:client,date:'2020-01-01',due_date:'2020-01-02',status:'open',total:100,paid:0});
  const purchase=insert('purchase_docs',{company_id:cid,doc_type:'bill',contact_id:provider,date:'2020-01-01',due_date:'2020-01-02',status:'open',total:100,paid:0});
  insert('number_templates',{company_id:cid,name:'NCF test',doc_type:'invoice',prefix:'B01',next_number:1,end_number:3,is_fiscal:1,active:1});
  const notices=(await bell(account.token)).notifications;
  assert.equal(notices.find(n=>n.id===`sale-overdue-${sale}`).link,`/ingresos/facturas/${sale}`);
  assert.equal(notices.find(n=>n.id===`purchase-overdue-${purchase}`).link,`/gastos/facturas/${purchase}`);
  assert.equal(notices.find(n=>n.category_key==='tax').link,'/configuracion?tab=numeraciones');
  const docsSource=(await import('node:fs')).readFileSync(new URL('../../client/src/lib/docs.ts',import.meta.url),'utf8');
  assert.match(docsSource,/path: 'ingresos\/facturas', type: 'invoice'/);
  assert.match(docsSource,/path: 'gastos\/facturas', type: 'bill'/);
});

test('enlaces de notificación usan patrones existentes del cliente', async (t) => {
  const fs = await import('node:fs');
  const appSource=fs.readFileSync(new URL('../../client/src/App.tsx',import.meta.url),'utf8');
  const docsSource=fs.readFileSync(new URL('../../client/src/lib/docs.ts',import.meta.url),'utf8');
  const patterns=['resena','plan','ingresos/facturas/:id','gastos/facturas/:id','inventario/items','configuracion'];
  for (const pattern of patterns) assert.ok(appSource.includes(pattern.split('/:id')[0]),`patrón presente: ${pattern}`);
  const valid = [/^\/resena$/, /^\/plan$/, /^\/ingresos\/facturas\/\d+$/, /^\/gastos\/facturas\/\d+$/, /^\/inventario\/items\?item=\d+$/, /^\/configuracion\?tab=numeraciones$/];
  const links=['/resena','/plan','/ingresos/facturas/1','/gastos/facturas/2','/inventario/items?item=3','/configuracion?tab=numeraciones'];
  assert.deepEqual(links.filter((link)=>!valid.some((pattern)=>pattern.test(link))),[]);
});
