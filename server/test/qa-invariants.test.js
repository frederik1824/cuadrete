import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { company, hospitality, project, apu, draft, openingLine, confirm, key, ok, get, all, insert, db, cleanup } from './fixtures/qa-harness.js';
import { rebuildLedger } from '../src/ledger.js';
import { reconcile } from '../src/reconcile.js';
import { getUsage } from '../src/subscription.js';
import { dgii_606Rows, dgii_607Rows } from '../src/reports/heavy-queries.js';
after(cleanup);
const near = (a,b,label) => assert.ok(Math.abs(a-b) <= 0.01,`${label}: ${a} != ${b}`);

test('NM9 invariantes: todos los módulos en una empresa', async t => {
  const a = await company(), cid = a.cid;
  const analysis = await apu(a), p = await project(a,2,analysis.vid);
  const category = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1',cid).id;
  ok(await a.call('POST','/purchases/bill',{contact_id:a.provider,cost_center_id:p.cost_center_id,lines:[
    {category_id:category,description:'Con partida',quantity:1,price:300,project_line_key:p.lines[0].line_key},
    {category_id:category,description:'Sin partida',quantity:1,price:50}]}));
  ok(await a.call('POST','/purchases/purchase_order',{contact_id:a.provider,cost_center_id:p.cost_center_id,lines:[{category_id:category,quantity:1,price:90,project_line_key:p.lines[1].line_key}]}));
  const h = await hospitality(a);
  ok(await a.call('PUT','/hospitality/settings',{legal_tip:true}));
  const o1 = await h.open(); await h.line(o1.id,{quantity:2}); ok(await h.pay(o1.id));
  const o2 = await h.open(); await h.line(o2.id); const split = await h.line(o2.id,{quantity:3});
  for (const line of split.lines) ok(await h.pay(o2.id,key(),[line.id]));
  const rum = ok(await a.call('POST','/items',{name:'Ron QA',type:'product',unit:'ml',price:3,cost:0,purchase_unit:'botella',purchase_factor:750,allow_negative:0}));
  ok(await a.call('POST','/purchases/bill',{contact_id:a.provider,warehouse_id:a.wh,lines:[{item_id:rum.id,quantity:2,price:1500,in_purchase_unit:true}]}));
  const kit = insert('items',{company_id:cid,type:'kit',name:'Combo QA',price:250,unit:'ud',track_inventory:1});
  insert('kit_components',{kit_id:kit,item_id:rum.id,quantity:60});
  insert('kit_components',{kit_id:kit,item_id:h.item.id,quantity:1});
  ok(await a.call('POST','/sales/invoice',{contact_id:a.client,warehouse_id:a.wh,lines:[{item_id:kit,quantity:2,price:250}]}));
  assert.equal(get('SELECT quantity FROM items WHERE id=?',rum.id).quantity,1380);
  const reportUrls = ['sales-general','sales-by-client','sales-by-item','sales-by-seller'];
  const reports = async () => Promise.all(reportUrls.map(async r => ok(await a.call('GET',`/reports/${r}?from=2026-01-01&to=2026-12-31`))));
  const fiscal = () => [dgii_606Rows,dgii_607Rows].map(fn => [...fn({get,iterate:all},{cid,from:'2026-01-01',to:'2026-12-31'}).rows]);
  const beforeReports = await reports(), beforeFiscal = fiscal(), beforeUsage = getUsage(cid,{start:'2020-01-01'});
  for (const [kind,contact,table,direction] of [['receivable',a.client,'sales_docs','in'],['payable',a.provider,'purchase_docs','out']]) {
    const id = await draft(a,[openingLine(contact)],kind); ok(await confirm(a,id));
    const doc = get(`SELECT * FROM ${table} WHERE opening_batch_id=?`,id);
    ok(await a.call('POST',`/payments/${direction}`,{contact_id:contact,account_id:a.bank,date:'2026-02-02',amount:40,allocations:[{doc_id:doc.id,amount:40}]}));
    assert.equal(get(`SELECT paid FROM ${table} WHERE id=?`,doc.id).paid,40);
  }
  await t.test('aperturas excluidas de 606/607, uso del plan y ventas por período', async () => {
    assert.deepEqual(fiscal(),beforeFiscal);
    assert.deepEqual(getUsage(cid,{start:'2020-01-01'}),beforeUsage);
    assert.deepEqual(await reports(),beforeReports);
    const report = ok(await a.call('GET','/reports/summary?from=2026-01-01&to=2026-12-31'));
    const commercial = get("SELECT SUM(total) n FROM sales_docs WHERE company_id=? AND opening_batch_id IS NULL AND doc_type='invoice' AND status NOT IN ('draft','void') AND date BETWEEN '2026-01-01' AND '2026-12-31'",cid).n;
    near(report.salesTotal,commercial,'ventas comerciales');
  });
  await t.test('débitos = créditos globalmente y por cada asiento', () => {
    const entries = all('SELECT e.id,SUM(l.debit) debit,SUM(l.credit) credit FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id WHERE e.company_id=? GROUP BY e.id',cid);
    assert.ok(entries.length > 10);
    for (const e of entries) near(e.debit,e.credit,`asiento ${e.id}`);
    near(entries.reduce((s,e)=>s+e.debit,0),entries.reduce((s,e)=>s+e.credit,0),'libro');
  });
  await t.test('costo de proyecto = libro; por partida + sin partida = real', async () => {
    const summary = ok(await a.call('GET',`/projects/${p.id}/summary`)), report = ok(await a.call('GET',`/projects/${p.id}/lines-report`));
    const cost = get("SELECT SUM(l.debit-l.credit) n FROM journal_lines l JOIN accounts ac ON ac.id=l.account_id JOIN journal_entries e ON e.id=l.entry_id WHERE e.company_id=? AND l.cost_center_id=? AND ac.type IN ('cost','expense')",cid,p.cost_center_id).n;
    near(summary.actual_cost,cost,'costo vs libro'); near(report.assigned+report.unassigned,cost,'partidas');
    near(report.rows.reduce((s,r)=>s+r.actual_cost,0),report.assigned,'suma filas');
    assert.equal(cost,350); assert.equal(summary.committed,90);
  });
  await t.test('existencias por artículo = suma de movimientos y valoración = libro', () => {
    for (const row of all('SELECT i.id,i.quantity,COALESCE(SUM(m.quantity),0) expected FROM items i LEFT JOIN inventory_movements m ON m.item_id=i.id AND m.company_id=i.company_id WHERE i.company_id=? GROUP BY i.id',cid)) near(row.quantity,row.expected,`artículo ${row.id}`);
    const mv = get('SELECT SUM(quantity*unit_cost) n FROM inventory_movements WHERE company_id=?',cid).n;
    const ledger = get("SELECT SUM(l.debit-l.credit) n FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts ac ON ac.id=l.account_id WHERE e.company_id=? AND ac.system_key='inventory'",cid).n;
    near(ledger,mv,'valor inventario');
  });
  await t.test('propina legal = 10% de base cobrada; dos cuentas y tres facturas', () => {
    const bills = all('SELECT d.* FROM hosp_bills b JOIN sales_docs d ON d.id=b.sales_doc_id WHERE b.company_id=?',cid);
    assert.equal(bills.length,3);
    const expected = get('SELECT SUM(l.quantity*i.price)*0.1 n FROM hosp_order_lines l JOIN items i ON i.id=l.item_id WHERE l.company_id=? AND l.bill_id IS NOT NULL',cid).n;
    near(bills.reduce((s,d)=>s+d.tip,0),expected,'propina');
    near(get('SELECT SUM(tip) n FROM sales_docs WHERE company_id=?',cid).n,60,'total propina');
  });
  await t.test('reconcile no encuentra hallazgos', () => {
    const result = reconcile(db,{sample:100000});
    const own = result.checks.flatMap(c=>c.sample.filter(row=>row.company_id===cid).map(row=>({check:c.id,...row})));
    assert.deepEqual(own,[]);
  });
  await t.test('rebuildLedger reproduce exactamente cada asiento y cada línea', () => {
    const snapshot = () => all('SELECT e.ref_type,e.ref_id,e.date,l.account_id,l.debit,l.credit,l.contact_id,l.cost_center_id FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id WHERE e.company_id=?',cid).map(r=>JSON.stringify({...r})).sort();
    const before = snapshot(); assert.ok(before.length>20); rebuildLedger(cid); assert.deepEqual(snapshot(),before);
  });
});
