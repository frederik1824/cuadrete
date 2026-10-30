import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
const dir = mkdtempSync(path.join(tmpdir(), 'modules-audit-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
const { app } = await import('../src/index.js');
const { db, get, all, insert, run } = await import('../src/db.js');
const { hashToken, addMovement, round2, today } = await import('../src/lib.js');
const { boundedNumber } = await import('../src/module-validation.js');
const { applyPromotions } = await import('../src/routes/pos-extra.js');
const { createSalesDoc } = await import('../src/routes/sales.js');
let remote = 0;
function request(method, url, token, body, ip) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) }, socket: { remoteAddress: ip || `127.2.${Math.floor(++remote / 250)}.${remote % 250 + 1}` }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k,v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s) { this.statusCode=s; }, write() {}, end(chunk) { const raw=String(chunk || 'null'); let data; try { data=JSON.parse(raw); } catch { data=raw; } resolve({ status:this.statusCode, data, headers:this.headers }); } });
    app.handle(req,res,reject);
  });
}
async function register(key) {
  const r = await request('POST','/auth/register','',{ name:`Admin ${key}`, email:`modules-${key}@test.local`, password:'Secret-test-123', company_name:`Empresa ${key}`, accept_terms:true });
  assert.equal(r.status,201,JSON.stringify(r.data));
  const cid=r.data.user.company_id;
  const contact=insert('contacts',{company_id:cid,name:`Privado ${key}`,is_client:1});
  const wh=get('SELECT id FROM warehouses WHERE company_id=? LIMIT 1',cid).id;
  const wh2=insert('warehouses',{company_id:cid,name:`Destino ${key}`});
  const item=insert('items',{company_id:cid,name:`Producto ${key}`,type:'product',price:100,cost:20,track_inventory:1,allow_negative:0});
  addMovement(cid,{item_id:item,warehouse_id:wh,quantity:10,unit_cost:20,date:today(),ref_type:'initial',ref_id:item});
  return {...r.data,cid,contact,wh,wh2,item};
}
function session(a, permissions, suffix) {
  const profile=insert('role_profiles',{company_id:a.cid,name:suffix,permissions:JSON.stringify(permissions)});
  const user=insert('users',{company_id:a.cid,name:suffix,email:`${suffix}@modules.local`,password_hash:'x',role:'user',profile_id:profile});
  const token=`modules-${suffix}`; insert('sessions',{token:hashToken(token),token_hash:hashToken(token),user_id:user}); return token;
}

test('módulos: cada ruta nueva A/B, permisos, límites, transacciones y tokens públicos', async (t) => {
  t.after(() => { db.close(); rmSync(dir,{recursive:true,force:true}); });
  const a=await register('a'), b=await register('b');
  const none=session(a,{},'none'), read=session(a,{inventory:'read',sales:'read',contacts:'read',reports:'read',pos:'read'},'reader');
  const writer=session(a,{inventory:'write',sales:'write',contacts:'write',reports:'write',pos:'write'},'writer');
  const transferBody={from_warehouse_id:a.wh,to_warehouse_id:a.wh2,lines:[{item_id:a.item,quantity:3}]};
  const transfer=await request('POST','/inventory-transfers',a.token,transferBody); assert.equal(transfer.status,200,JSON.stringify(transfer.data));
  const tid=transfer.data.id;
  const promoBody={name:'Oferta A',kind:'fixed_discount',fixed_discount:10,item_id:a.item};
  const promo=await request('POST','/promotions',a.token,promoBody); assert.equal(promo.status,201,JSON.stringify(promo.data));
  const pid=promo.data.id;
  const serviceBody={contact_id:a.contact,equipment_type:'Equipo A',fault_reported:'Privado A',technician_id:a.user.id,items:[{type:'part',item_id:a.item,description:'Pieza',quantity:1.25,unit_price:10.13}]};
  const order=await request('POST','/service-orders',a.token,serviceBody); assert.equal(order.status,201,JSON.stringify(order.data));
  const oid=order.data.id;
  const invoice=insert('sales_docs',{company_id:a.cid,doc_type:'invoice',number:'R-A',contact_id:a.contact,date:today(),status:'open',subtotal:100,total:100});
  const report=insert('customer_payment_reports',{company_id:a.cid,doc_id:invoice,contact_id:a.contact,amount:45,reference:'Privado A',date:today()});
  const cross = [
    ['PUT',`/sellers/${a.user.id}/commission`,{commission_pct:10}], ['GET',`/commissions?seller_id=${a.user.id}`],
    ['GET',`/inventory-transfers/${tid}`],['POST',`/inventory-transfers/${tid}/receive`,{}],['POST',`/inventory-transfers/${tid}/void`,{}],['POST','/inventory-transfers',transferBody],['GET',`/inventory-transfers?from_warehouse_id=${a.wh}`],
    ['GET',`/loyalty/contacts/${a.contact}`],['POST','/loyalty/adjust',{contact_id:a.contact,points:10}],['POST','/loyalty/redeem',{contact_id:a.contact,points:10}],
    ['GET',`/service-orders/${oid}`],['PUT',`/service-orders/${oid}`,serviceBody],['POST',`/service-orders/${oid}/status`,{status:'diagnosing'}],['POST',`/service-orders/${oid}/invoice`,{}],['POST',`/service-orders/${oid}/tracking`,{}],['POST','/service-orders',serviceBody],['GET',`/service-orders?contact_id=${a.contact}`],
    ['GET',`/promotions/${pid}`],['PUT',`/promotions/${pid}`,promoBody],['POST',`/promotions/${pid}/toggle`,{}],['DELETE',`/promotions/${pid}`],['POST','/promotions',promoBody],
    ['GET',`/payment-reports/${report}`],['POST',`/payment-reports/${report}/approve`,{}],['POST',`/payment-reports/${report}/reject`,{reason:'Revisar'}],['GET',`/payment-reports?doc_id=${invoice}`],
  ];
  for(const [method,url,body] of cross) {
    const r=await request(method,url,b.token,body); assert.equal(r.status,404,`${method} ${url}: ${JSON.stringify(r.data)}`);
    assert.equal((await request(method,url,none,body)).status,403,`sin permisos ${url}`);
    if(method !== 'GET') assert.equal((await request(method,url,read,body)).status,403,`solo lectura ${url}`);
  }
  const lists=['/commissions','/inventory-transfers','/loyalty/settings','/loyalty/ranking','/service-orders','/promotions','/promotions/active-list','/payment-reports','/payment-reports/pending-count'];
  for(const url of lists) {
    const r=await request('GET',url,b.token); assert.equal(r.status,200,url); assert.doesNotMatch(JSON.stringify(r.data),/Privado A|Equipo A|Oferta A|Producto A/);
    assert.equal((await request('GET',url,none)).status,403,url);
  }
  for(const [method,url,body] of [['GET','/commissions'],['PUT',`/sellers/${a.user.id}/commission`,{commission_pct:5}],['PUT','/loyalty/settings',{}],['POST','/loyalty/adjust',{contact_id:a.contact,points:1}],['GET','/promotions'],['POST','/promotions',promoBody]])
    assert.equal((await request(method,url,writer,body)).status,403,`administración ${url}`);
  assert.equal((await request('GET','/promotions/active-list',writer)).status,200);
  assert.equal((await request('PUT','/loyalty/settings',none,{})).status,403);
  assert.equal((await request('POST','/pos/sync-offline',a.token,{sales:[{}]})).status,503);
  // IDs anidados: B usa padres propios con producto, técnico y factura de A.
  for (const body of [{...serviceBody,contact_id:b.contact},{...serviceBody,contact_id:b.contact,technician_id:b.user.id}])
    assert.equal((await request('POST','/service-orders',b.token,body)).status,404);
  assert.equal((await request('POST','/inventory-transfers',b.token,{...transferBody,from_warehouse_id:b.wh,to_warehouse_id:b.wh2})).status,404);
  // Estado y stock se comprueban dentro de tx, incluidas recepciones y anulaciones.
  const receipts=await Promise.all([request('POST',`/inventory-transfers/${tid}/receive`,a.token,{}),request('POST',`/inventory-transfers/${tid}/receive`,a.token,{})]);
  assert.deepEqual(receipts.map(r=>r.status).sort(),[200,400]);
  assert.equal(get('SELECT SUM(quantity) n FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?',a.cid,a.item,a.wh2).n,3);
  addMovement(a.cid,{item_id:a.item,warehouse_id:a.wh2,quantity:-3,date:today(),ref_type:'test',ref_id:1});
  assert.equal((await request('POST',`/inventory-transfers/${tid}/void`,a.token,{})).status,409);
  assert.equal((await request('POST','/inventory-transfers',a.token,{...transferBody,lines:[{item_id:a.item,quantity:8}]})).status,400);
  // Ningún pago ni saldo cambia al resolver desde cualquiera de las dos URLs.
  const paymentsBefore=get('SELECT COUNT(*) n FROM payments WHERE company_id=?',a.cid).n;
  assert.equal((await request('POST',`/payment-reports/${report}/approve`,a.token,{})).status,200);
  assert.equal((await request('POST',`/sales/invoice/${invoice}/payment-reports/${report}/accept`,a.token,{})).status,409);
  assert.equal(get('SELECT paid FROM sales_docs WHERE id=?',invoice).paid,0);
  assert.equal(get('SELECT COUNT(*) n FROM payments WHERE company_id=?',a.cid).n,paymentsBefore);
  const reviewed=get('SELECT * FROM customer_payment_reports WHERE id=?',report); assert.equal(reviewed.resolved_by,a.user.id); assert.ok(reviewed.resolved_at);
  const report2=insert('customer_payment_reports',{company_id:a.cid,doc_id:invoice,contact_id:a.contact,amount:25,reference:'R2',date:today()});
  assert.equal((await request('POST',`/sales/invoice/${invoice}/payment-reports/${report2}/reject`,a.token,{reason:'No coincide'})).status,200);
  assert.equal(get('SELECT rejection_reason FROM customer_payment_reports WHERE id=?',report2).rejection_reason,'No coincide');
  // Programa apagado por defecto; acumulación y canje atómicos.
  assert.equal((await request('GET','/loyalty/settings',a.token)).data.enabled,0);
  const cfg={enabled:1,points_per_amount:100,point_value:1.25,min_redeem_points:0};
  for(const company of [a,b]) assert.equal((await request('PUT','/loyalty/settings',company.token,cfg)).status,200);
  assert.equal((await request('POST','/loyalty/adjust',a.token,{contact_id:a.contact,points:10})).status,200);
  assert.equal((await request('POST','/loyalty/adjust',b.token,{contact_id:b.contact,points:10})).status,200);
  assert.equal((await request('POST','/loyalty/redeem',b.token,{contact_id:b.contact,points:5,doc_id:invoice})).status,404);
  const redeems=await Promise.all([request('POST','/loyalty/redeem',a.token,{contact_id:a.contact,points:7}),request('POST','/loyalty/redeem',a.token,{contact_id:a.contact,points:7})]);
  assert.deepEqual(redeems.map(r=>r.status).sort(),[200,400]); assert.equal(get('SELECT loyalty_points FROM contacts WHERE id=?',a.contact).loyalty_points,3);
  assert.equal(redeems.find(r=>r.status===200).data.amount_equivalent,8.75);
  for(const invalid of [-1,'NaN','Infinity',1e20,null]) {
    assert.equal((await request('POST','/loyalty/redeem',a.token,{contact_id:a.contact,points:invalid})).status,400);
    assert.equal((await request('POST','/promotions',a.token,{...promoBody,fixed_discount:invalid})).status,400);
    assert.equal((await request('POST','/service-orders',a.token,{...serviceBody,items:[{type:'part',item_id:a.item,quantity:1,unit_price:invalid}]})).status,400);
  }
  for(const invalid of [NaN,Infinity,-Infinity,1e20]) assert.throws(()=>boundedNumber(invalid,'Monto'));
  assert.equal(boundedNumber(1.005,'Monto'),1.01);
  // Promociones: recálculo de cuatro tipos y compra mínima desde el servidor.
  assert.equal(applyPromotions(a.cid,[{item_id:a.item,quantity:2,price:100}])[0].discount_pct,10);
  for(const [body,pct] of [[{kind:'fixed_price',fixed_price:75},25],[{kind:'bogo',buy_qty:2,pay_qty:1},50],[{kind:'percent',percent:12.5},12.5]]) {
    assert.equal((await request('PUT',`/promotions/${pid}`,a.token,{name:'Promo',item_id:a.item,...body})).status,200);
    assert.equal(applyPromotions(a.cid,[{item_id:a.item,quantity:2,price:100}])[0].discount_pct,pct);
  }
  await request('PUT',`/promotions/${pid}`,a.token,{...promoBody,min_order_amount:500});
  assert.equal(applyPromotions(a.cid,[{item_id:a.item,quantity:2,price:100}])[0].discount_pct,0);
  // Comisiones: facturas reales, pagos/anticipos, excluye borrador/anulada y A/B.
  await request('PUT',`/sellers/${a.user.id}/commission`,a.token,{commission_pct:10,commission_basis:'collected'});
  run('UPDATE sales_docs SET seller=? WHERE id=?',String(a.user.id),invoice);
  const payment=insert('payments',{company_id:a.cid,account_id:get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1',a.cid).id,direction:'in',number:'P-A',date:today(),contact_id:a.contact,amount:50,status:'open'});
  insert('payment_allocations',{payment_id:payment,sales_doc_id:invoice,amount:50});
  let commission=await request('GET',`/commissions?from=${today()}&to=${today()}&basis=seller_default&seller_id=${a.user.id}`,a.token);
  assert.equal(commission.status,200); assert.equal(commission.data.kpis.total_commission,5);
  run("UPDATE sales_docs SET status='draft' WHERE id=?",invoice);
  assert.equal((await request('GET',`/commissions?basis=collected&seller_id=${a.user.id}`,a.token)).data.kpis.total_commission,0);
  run("UPDATE sales_docs SET status='void' WHERE id=?",invoice);
  assert.equal((await request('GET',`/commissions?basis=invoiced&seller_id=${a.user.id}`,a.token)).data.kpis.total_commission,0);
  // Orden: total redondeado, máquina de estados, factura por flujo estándar sin duplicar.
  let detail=await request('GET',`/service-orders/${oid}`,a.token); assert.equal(detail.data.total,round2(1.25*10.13));
  assert.equal((await request('POST',`/service-orders/${oid}/status`,a.token,{status:'delivered'})).status,409);
  for(const status of ['diagnosing','repairing','ready']) assert.equal((await request('POST',`/service-orders/${oid}/status`,a.token,{status})).status,200);
  const invoiced=await request('POST',`/service-orders/${oid}/invoice`,a.token,{}); assert.equal(invoiced.status,200,JSON.stringify(invoiced.data));
  assert.equal((await request('POST',`/service-orders/${oid}/invoice`,a.token,{})).status,409);
  assert.equal((await request('PUT',`/service-orders/${oid}`,a.token,serviceBody)).status,409);
  // Seguimiento solo por capacidad, mínimo y sin enumeración; renovar invalida el anterior.
  const token=detail.data.public_token; assert.ok(Buffer.from(token,'base64url').length>=16);
  const pub=await request('GET',`/public/service-tracking/${token}`); assert.equal(pub.status,200);
  assert.deepEqual(Object.keys(pub.data).sort(),['company_name','date','delivered_at','due_date','equipment_type','number','status']);
  assert.equal(pub.headers['cache-control'],'no-store'); assert.match(pub.headers['x-robots-tag'],/noindex/);
  for(const bad of ['123', 'x'.repeat(24)]) assert.equal((await request('GET',`/public/service-tracking/${bad}`)).status,404);
  run("UPDATE service_orders SET public_token_expires_at='2000-01-01' WHERE id=?",oid);
  assert.equal((await request('GET',`/public/service-tracking/${token}`)).status,404);
  const renewed=await request('POST',`/service-orders/${oid}/tracking`,a.token,{}); assert.equal(renewed.status,200);
  assert.equal((await request('GET',`/public/service-tracking/${token}`)).status,404);
  assert.equal((await request('POST',`/service-orders/${oid}/tracking`,a.token,{revoke:true})).status,200);
  assert.equal((await request('GET',`/public/service-tracking/${renewed.data.public_token}`)).status,404);
  for(let i=0;i<60;i++) assert.equal((await request('GET','/public/service-tracking/not-a-token','',undefined,'192.0.2.99')).status,404);
  const limited=await request('GET','/public/service-tracking/not-a-token','',undefined,'192.0.2.99'); assert.equal(limited.status,429); assert.ok(limited.headers['retry-after']);
  // Acumulación se revierte al anular y no se duplica al reejecutar el recálculo.
  const sale=createSalesDoc(a.cid,a.user.id,'invoice',{contact_id:a.contact,date:today(),lines:[{description:'Servicio',quantity:1,price:250}]});
  assert.equal(get('SELECT loyalty_points FROM contacts WHERE id=?',a.contact).loyalty_points,5);
  const { syncInvoicePoints }=await import('../src/loyalty-ledger.js');
  const { tx }=await import('../src/db.js'); tx(()=>syncInvoicePoints(a.cid,sale,a.user.id));
  assert.equal(get('SELECT loyalty_points FROM contacts WHERE id=?',a.contact).loyalty_points,5);
  assert.equal((await request('POST',`/sales/invoice/${sale}/void`,a.token,{})).status,200);
  assert.equal(get('SELECT loyalty_points FROM contacts WHERE id=?',a.contact).loyalty_points,3);
});
