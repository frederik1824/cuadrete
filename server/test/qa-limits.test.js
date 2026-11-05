import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { company, hospitality, project, apu, draft, openingLine, confirm, key, ok, get, all, insert, run, tx, cleanup } from './fixtures/qa-harness.js';
after(cleanup);
const statuses = [];
const controlled = r => { statuses.push(r.status); assert.ok([400,404].includes(r.status),`esperado 400/404, recibido ${r.status}: ${JSON.stringify(r.data).slice(0,300)}`); };

test('NM9 límites: entradas hostiles con contexto válido', async t => {
  const a = await company(), h = await hospitality(a), o = await h.open(), p = await project(a), analysis = await apu(a);
  const pv = ok(await a.call('POST',`/projects/${p.id}/versions`,{}));
  const av = ok(await a.call('POST',`/apu/${analysis.id}/versions`,{}));
  const baseLine = {code:'X',description:'X',unit:'ud',quantity:1,unit_cost:1,unit_price:2};
  const budget = line => ({chapters:[{code:'1',name:'Capítulo',lines:[{...baseLine,...line}]}]});
  const resource = extra => ({resources:[{type:'labor',description:'Oficial',unit:'ud',daily_cost:100,yield_per_day:1,...extra}]});
  // NaN e Infinity no son literales JSON: sus representaciones textuales prueban el límite HTTP
  // sin convertir inadvertidamente ambos a null mediante JSON.stringify.
  const invalid = ['NaN','Infinity',-1,1e12,'no-numérico',0.000001];
  for (const value of invalid) {
    const options = {};
    await t.test(`projects cantidad ${value}`,options,async()=>controlled(await a.call('PUT',`/projects/${p.id}/versions/${pv.id}`,budget({quantity:value}))));
    await t.test(`apu rendimiento ${value}`,options,async()=>controlled(await a.call('PUT',`/apu/${analysis.id}/versions/${av.id}`,resource({yield_per_day:value}))));
    await t.test(`hospitality cantidad ${value}`,options,async()=>controlled(await a.call('POST',`/hospitality/orders/${o.id}/lines`,{item_id:h.item.id,quantity:value})));
    await t.test(`opening balance ${value}`,options,async()=>{
      const id = await draft(a,[openingLine(a.client,{balance:value})]);
      controlled(await confirm(a,id));
    });
  }
  // Decisión D-027: el exceso de precisión se normaliza (2 decimales; 4 en rendimientos y costos del APU), no se rechaza.
  await t.test('exceso de decimales: se normaliza sin error y el APU conserva 4 decimales', async () => {
    const wall = ok(await a.call('PUT',`/projects/${p.id}/versions/${pv.id}`,budget({quantity:1.123456})));
    assert.equal(wall.chapters[0].lines[0].quantity, 1.12);
    const line = ok(await a.call('POST',`/hospitality/orders/${o.id}/lines`,{item_id:h.item.id,quantity:1.123456}));
    assert.equal(line.lines.at(-1).quantity, 1.12);
    const apuRes = ok(await a.call('PUT',`/apu/${analysis.id}/versions/${av.id}`,{resources:[{type:'material',description:'Arena',unit:'m³',quantity:0.333,unit_cost:1.3333,waste_pct:0}, {type:'labor',description:'Oficial',unit:'ud',daily_cost:100,yield_per_day:1.123456}]}));
    assert.equal(apuRes.resources[0].quantity, 0.333, '0,333 no puede volverse 0,33');
    assert.equal(apuRes.resources[0].unit_cost, 1.3333);
    assert.equal(apuRes.resources[1].yield_per_day, 1.1235);
    const id = await draft(a,[openingLine(a.client,{balance:1.123456})]);
    ok(await confirm(a,id));
  });
  for (const [name,method,url,body] of [
    ['projects texto','PUT',`/projects/${p.id}`,{name:'x'.repeat(10000)}],
    ['apu texto','PUT',`/apu/${analysis.id}`,{name:'x'.repeat(10000)}],
    ['hospitality texto','POST',`/hospitality/orders/${o.id}/lines`,{item_id:h.item.id,quantity:1,note:'x'.repeat(10000)}],
    ['projects fecha','PUT',`/projects/${p.id}`,{start_date:'2026-02-30'}],
    ['opening fecha','POST','/opening-balances/batches',{kind:'receivable',cut_off_date:'2026-02-30'}],
  ]) await t.test(name,async()=>controlled(await a.call(method,url,body)));
  await t.test('opening referencia de 10.000 caracteres',async()=>{
    const id = await draft(a,[openingLine(a.client,{source_reference:'x'.repeat(10000)})]);
    controlled(await confirm(a,id));
  });
  for (const url of ['/projects/no-numérico','/apu/no-numérico','/hospitality/orders/no-numérico','/opening-balances/batches/no-numérico']) await t.test(`id inválido ${url}`,async()=>controlled(await a.call('GET',url)));
  await t.test('ninguna entrada hostil produce error 5xx (incluidos los TODO)',()=>assert.ok(statuses.every(s=>s<500),JSON.stringify(statuses)));
});

test('NM9 rendimiento: presupuestos con datos masivos', async t => {
  const a = await company(), p = await project(a,1), h = await hospitality(a);
  // Preparación SQL fuera del cronómetro: evita que el límite HTTP de 200 KB del editor
  // confunda la medición de los GET. Se conservan las relaciones reales de la versión aprobada.
  tx(()=>{
    const sample = get('SELECT * FROM project_budget_lines WHERE version_id=?',p.vid);
    for(let i=1;i<2000;i++) { const {id,...row}=sample; insert('project_budget_lines',{...row,code:`L${i}`,line_key:`perf-${i}`,sort:i}); }
    run('UPDATE project_budget_versions SET total_cost=20000,total_price=40000 WHERE id=?',p.vid);
    const expense = get("SELECT id FROM accounts WHERE company_id=? AND type='expense' AND is_group=0 LIMIT 1",a.cid).id;
    const payable = get("SELECT id FROM accounts WHERE company_id=? AND system_key='payable'",a.cid).id;
    for(let i=0;i<2500;i++) {
      const eid=insert('journal_entries',{company_id:a.cid,date:'2026-06-01',description:'QA carga',ref_type:'manual'});
      insert('journal_lines',{entry_id:eid,account_id:expense,debit:1,credit:0,cost_center_id:p.cost_center_id});
      insert('journal_lines',{entry_id:eid,account_id:payable,debit:0,credit:1,cost_center_id:p.cost_center_id});
    }
    for(let i=1;i<100;i++) insert('hosp_tables',{company_id:a.cid,area_id:h.area.id,name:`Mesa ${i}`});
    const tables=all('SELECT id FROM hosp_tables WHERE company_id=? ORDER BY id',a.cid);
    for(let i=0;i<50;i++) insert('hosp_orders',{company_id:a.cid,shift_id:h.shift.id,kind:'restaurant',table_id:tables[i].id,waiter_user_id:a.user.id});
  });
  async function measured(name,url,limit,verify) {
    await t.test(name,async st=>{
      const start=performance.now(); const result=await a.call('GET',url); const ms=performance.now()-start;
      st.diagnostic(`${name}: ${ms.toFixed(2)} ms (límite ${limit} ms)`);
      const data=ok(result); verify(data); assert.ok(ms<limit,`${ms.toFixed(2)} ms >= ${limit}`);
    });
  }
  assert.equal(get('SELECT COUNT(*) n FROM project_budget_lines WHERE version_id=?',p.vid).n,2000);
  assert.equal(get('SELECT COUNT(*) n FROM journal_lines WHERE cost_center_id=?',p.cost_center_id).n,5000);
  await measured('summary 2000 partidas / 5000 líneas',`/projects/${p.id}/summary`,500,d=>assert.equal(d.actual_cost,2500));
  await measured('lines-report 2000 partidas',`/projects/${p.id}/lines-report`,500,d=>assert.equal(d.rows.length,2000));
  await measured('layout 100 mesas / 50 cuentas','/hospitality/layout',300,d=>{
    assert.equal(d.areas.flatMap(x=>x.tables).length,100);
    assert.equal(d.areas.flatMap(x=>x.tables).filter(x=>x.status==='occupied').length,50);
  });
  tx(()=>{for(let i=50;i<500;i++) insert('hosp_orders',{company_id:a.cid,shift_id:h.shift.id,kind:'bar',tab_name:`Carga ${i}`,waiter_user_id:a.user.id});});
  assert.equal(get("SELECT COUNT(*) n FROM hosp_orders WHERE company_id=? AND status='open'",a.cid).n,500);
  await measured('orders 500 cuentas abiertas','/hospitality/orders',500,d=>assert.ok(d.length>0));
  const id=await draft(a,Array.from({length:2000},()=>openingLine(a.client)));
  await t.test('confirmar 2000 saldos iniciales',async st=>{
    const start=performance.now(); const result=await confirm(a,id); const ms=performance.now()-start;
    st.diagnostic(`confirm 2000: ${ms.toFixed(2)} ms (límite 5000 ms)`);
    ok(result); assert.equal(get('SELECT COUNT(*) n FROM sales_docs WHERE opening_batch_id=?',id).n,2000);
    assert.ok(ms<5000,`${ms.toFixed(2)} ms >= 5000`);
  });
});
