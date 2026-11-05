import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { company, hospitality, project, apu, draft, confirm, key, request, routes, ok, get, run, insert, cleanup } from './fixtures/qa-harness.js';
after(cleanup);

test('NM9 guardias: inventario completo de rutas Express', async t => {
  const a = await company(), b = await company();
  const p = await project(b), analysis = await apu(b), h = await hospitality(b), o = await h.open(), lines = await h.line(o.id);
  const batch = await draft(b); ok(await confirm(b,batch));
  const doc = get('SELECT id FROM sales_docs WHERE opening_batch_id=?',batch).id;
  const crewBody = { name: 'QA cuadrilla', members: [{ role: 'Oficial', quantity: 1, daily_wage: 100 }] };
  const crew = ok(await b.call('POST', '/apu/crews', crewBody));
  const discovered = routes();
  for (const module of ['projects','apu','hospitality','opening-balances']) assert.ok(discovered.some(r => r.url.startsWith(`/${module}/`)), module);
  assert.ok(discovered.length >= 59, `descubiertas ${discovered.length}`);
  t.diagnostic(`Rutas descubiertas: ${discovered.length}; con parámetros: ${discovered.filter(r => r.url.includes(':')).length}`);
  function concrete(url) {
    let id = url.startsWith('/projects') ? p.id : url.startsWith('/apu/crews') ? crew.id : url.startsWith('/apu') ? analysis.id : url.startsWith('/opening-balances') ? batch : url.includes('/areas/') ? h.area.id : url.includes('/tables/') ? h.table.id : o.id;
    const ids = { id, vid: url.startsWith('/apu') ? analysis.vid : p.vid, lid: lines.lines[0].id, ccId: p.cost_center_id, docId: doc };
    return url.replace(/:(\w+)/g, (_, param) => { assert.ok(ids[param], `parámetro sin fixture: ${param}`); return ids[param]; }) + (url.endsWith('/compare') ? `?a=${p.vid}&b=${p.vid}` : '');
  }
  function body(url) {
    if (url.includes('/crews/')) return crewBody;
    if (url.includes('/tables/')) return { name: 'QA mesa', area_id: h.area.id };
    return { name: 'QA intento', code: 'QA-intento', reason: 'QA', date: '2026-02-02', amount: 1, quantity: 1, item_id: h.item.id, lines: [], chapters: [], resources: [], payments: [{ method: 'cash', amount: 100 }], physical_pct: 10, line_key: p.lines[0].line_key, table_id: h.table.id };
  }
  run('UPDATE company_modules SET enabled=0 WHERE company_id=?',a.cid);
  for (const r of discovered.filter(r => !r.url.startsWith('/opening-balances'))) await t.test(`apagado: ${r.method} ${r.url}`, async () => {
    assert.equal((await a.call(r.method,concrete(r.url),r.method === 'GET' ? null : body(r.url),key())).status,403);
  });
  // Un usuario no admin con permisos de escritura distingue la guardia de rol del permiso.
  const profile = insert('role_profiles',{company_id:a.cid,name:'QA write',permissions:JSON.stringify({accounting:'write',projects:'write',apu:'write',hospitality:'write'})});
  run("UPDATE users SET role='user',profile_id=? WHERE id=?",profile,a.user.id);
  for (const r of discovered.filter(r => r.url.startsWith('/opening-balances'))) await t.test(`no admin: ${r.method} ${r.url}`, async () => {
    assert.equal((await a.call(r.method,concrete(r.url),r.method === 'GET' ? null : body(r.url),key())).status,403);
  });
  run("UPDATE users SET role='admin' WHERE id=?",a.user.id);
  run('UPDATE company_modules SET enabled=1 WHERE company_id=?',a.cid);
  for (const r of discovered.filter(r => r.url.includes(':'))) await t.test(`tenant ajeno: ${r.method} ${r.url}`, async () => {
    const res = await a.call(r.method,concrete(r.url),r.method === 'GET' ? null : body(r.url),key());
    assert.ok([403,404].includes(res.status),`${res.status}: ${JSON.stringify(res.data)}`);
  });
  run("UPDATE role_profiles SET permissions=? WHERE id=?",JSON.stringify({accounting:'read',projects:'read',apu:'read',hospitality:'read'}),profile);
  run("UPDATE users SET role='user',profile_id=? WHERE id=?",profile,a.user.id);
  // Control positivo: el usuario sí tiene lectura, los 403 de escritura no son por falta de sesión.
  for (const url of ['/projects','/apu','/hospitality/orders']) ok(await a.call('GET',url));
  for (const r of discovered.filter(r => ['POST','PUT','PATCH','DELETE'].includes(r.method))) await t.test(`read no escribe: ${r.method} ${r.url}`, async () => {
    assert.equal((await request(r.method,concrete(r.url),body(r.url),a.token,key())).status,403);
  });
});
