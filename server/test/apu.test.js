import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'apu-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, run } = await import('../src/db.js');

function request(method, url, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' } });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; },
      writeHead(code, headers) { this.statusCode = code; Object.assign(this.headers, headers || {}); return this; },
      write(chunk) { this.body = (this.body || '') + chunk; return true; },
      end(chunk) { if (chunk) this.body = (this.body || '') + chunk; let data = null; try { data = JSON.parse(this.body); } catch {} resolve({ status: this.statusCode, data }); } });
    app.handle(req, res, reject);
  });
}
async function register(email, name) {
  const r = await request('POST', '/auth/register', { name: 'Admin', email, password: 'Strong-pass-22', company_name: name, accept_terms: true, demo: true });
  assert.equal(r.status, 201); return r.data;
}
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const enable = (cid) => run("INSERT OR REPLACE INTO company_modules(company_id, module_key, enabled) VALUES(?, 'apu', 1)", cid);

test('APU: análisis, versiones, cuadrillas, actualización de precios y aislamiento (NM4)', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = await register('a@apu.test', 'Constructora A'), b = await register('b@apu.test', 'Constructora B');
  const cidA = a.user.company_id, cidB = b.user.company_id, T = a.token;
  const cement = ok(await request('POST', '/items', { name: 'Cemento gris 42.5 kg', type: 'product', price: 600, cost: 500, unit: 'saco' }, T), 'cemento');
  const itemB = ok(await request('POST', '/items', { name: 'Ajeno', type: 'product', price: 1, cost: 1 }, b.token), 'artículo B');
  let analysis, v1;
  const resources = (crewId) => [
    { type: 'material', item_id: cement.id, description: 'Cemento', unit: 'saco', quantity: 0.5, unit_cost: 500, waste_pct: 5 },  // 262.5
    { type: 'labor', description: 'Albañil', unit: 'día', daily_cost: 1500, yield_per_day: 10 },                                  // 150
    { type: 'crew', crew_id: crewId, description: 'Cuadrilla de vaciado', unit: 'día', daily_cost: 4000, yield_per_day: 20 },      // 200
    { type: 'equipment', description: 'Mezcladora', unit: 'día', daily_cost: 2000, yield_per_day: 25 },                           // 80
  ];

  await t.test('módulo apagado → 403; permiso en perfiles', async () => {
    assert.equal((await request('GET', '/apu', null, T)).status, 403);
    enable(cidA);
    assert.equal((await request('GET', '/apu', null, T)).status, 200);
    assert.equal((await request('GET', '/apu', null, b.token)).status, 403);
  });

  let crew;
  await t.test('cuadrillas: costo diario calculado; aislamiento', async () => {
    crew = ok(await request('POST', '/apu/crews', { name: 'Vaciado', members: [{ role: 'Albañil', quantity: 2, daily_wage: 1500 }, { role: 'Ayudante', quantity: 1, daily_wage: 1000 }] }, T), 'cuadrilla');
    assert.equal(crew.daily_cost, 4000);
    assert.equal((await request('POST', '/apu/crews', { name: 'Vacía', members: [] }, T)).status, 400);
    enable(cidB);
    assert.equal((await request('PUT', `/apu/crews/${crew.id}`, { name: 'Robada', members: [{ role: 'x', quantity: 1, daily_wage: 1 }] }, b.token)).status, 404);
  });

  await t.test('crear y calcular en el servidor; porcentajes y base de utilidad', async () => {
    analysis = ok(await request('POST', '/apu', { code: 'APU-001', name: 'Losa de hormigón', unit: 'm²', category: 'Estructura',
      indirect_pct: 10, admin_pct: 5, profit_pct: 10, tools_pct_of_labor: 5, resources: resources(crew.id) }, T), 'crear');
    v1 = get("SELECT * FROM apu_versions WHERE analysis_id=? AND version_no=1", analysis.id);
    // directo = 262.5 + 150 + 200 + 80 + 5 % × (150 + 200) = 710
    assert.equal(v1.direct_cost, 710); assert.equal(v1.indirect_cost, 71); assert.equal(v1.admin_cost, 35.5);
    assert.equal(v1.profit, 81.65); assert.equal(v1.unit_price, 898.15); assert.equal(v1.profit_base, 'subtotal');
    const direct = ok(await request('PUT', `/apu/${analysis.id}/versions/${v1.id}`, { profit_base: 'direct' }, T), 'base directo');
    assert.equal(direct.profit, 71); assert.equal(direct.unit_price, 887.5);
    assert.equal(direct.resources.length, 4, 'conserva recursos si no se envían');
    ok(await request('PUT', `/apu/${analysis.id}/versions/${v1.id}`, { profit_base: 'subtotal' }, T), 'volver a subtotal');
    const preview = ok(await request('POST', '/apu/preview', { resources: resources(crew.id), indirect_pct: 0 }, T), 'vista previa');
    assert.equal(preview.direct_cost, 692.5); assert.equal(get('SELECT COUNT(*) n FROM apu_versions').n, 1, 'la vista previa no escribe');
  });

  await t.test('validaciones', async () => {
    for (const bad of [
      [{ type: 'labor', description: 'X', unit: 'día', daily_cost: 100, yield_per_day: 0 }],
      [{ type: 'material', description: 'X', unit: 'u', quantity: 1, unit_cost: 1, waste_pct: 100 }],
      [{ type: 'otro', description: 'X', unit: 'u' }],
      [{ type: 'material', description: '', unit: 'u', quantity: 1, unit_cost: 1 }],
    ]) assert.equal((await request('POST', '/apu/preview', { resources: bad }, T)).status, 400, JSON.stringify(bad));
    assert.equal((await request('POST', '/apu/preview', { resources: [{ type: 'material', item_id: itemB.id, description: 'X', unit: 'u', quantity: 1, unit_cost: 1 }] }, T)).status, 404, 'artículo de otra empresa');
    assert.equal((await request('POST', '/apu/preview', { resources: [], profit_base: 'otra' }, T)).status, 400);
    assert.equal((await request('POST', '/apu', { code: 'APU-001', name: 'Dup', unit: 'm²' }, T)).status, 409);
    assert.equal((await request('PUT', `/apu/${analysis.id}`, { code: 'OTRO' }, T)).status, 400);
  });

  await t.test('aprobar: inmutable; v2 con motivo; cambiar la cuadrilla no altera el APU', async () => {
    ok(await request('POST', `/apu/${analysis.id}/versions/${v1.id}/approve`, {}, T), 'aprobar v1');
    assert.equal((await request('PUT', `/apu/${analysis.id}/versions/${v1.id}`, { indirect_pct: 0 }, T)).status, 409);
    ok(await request('PUT', `/apu/crews/${crew.id}`, { name: 'Vaciado', members: [{ role: 'Albañil', quantity: 3, daily_wage: 2000 }] }, T), 'subir cuadrilla');
    assert.equal(get('SELECT unit_price FROM apu_versions WHERE id=?', v1.id).unit_price, 898.15);
    const v2 = ok(await request('POST', `/apu/${analysis.id}/versions`, {}, T), 'v2');
    assert.equal(v2.version_no, 2); assert.equal(v2.unit_price, 898.15);
    assert.equal((await request('POST', `/apu/${analysis.id}/versions`, {}, T)).status, 409, 'un solo borrador');
    assert.equal((await request('POST', `/apu/${analysis.id}/versions/${v2.id}/approve`, {}, T)).status, 400, 'motivo');
    ok(await request('POST', `/apu/${analysis.id}/versions/${v2.id}/approve`, { reason: 'Revisión' }, T), 'aprobar v2');
    assert.equal(get('SELECT status FROM apu_versions WHERE id=?', v1.id).status, 'superseded');
  });

  await t.test('actualizar precios desde el inventario crea v+1 y no toca la vigente', async () => {
    run('UPDATE items SET cost=600 WHERE id=?', cement.id);
    const current = get('SELECT current_version_id id, (SELECT unit_price FROM apu_versions WHERE id=current_version_id) price FROM apu_analyses WHERE id=?', analysis.id);
    const r = ok(await request('POST', `/apu/${analysis.id}/reprice`, {}, T), 'reprice');
    assert.equal(r.unit_price_before, current.price);
    assert.deepEqual(r.changes, [{ description: 'Cemento', from: 500, to: 600 }]);
    assert.ok(r.unit_price_after > r.unit_price_before);
    assert.equal(get('SELECT unit_price FROM apu_versions WHERE id=?', current.id).unit_price, current.price, 'vigente intacta');
    assert.equal(get('SELECT status FROM apu_versions WHERE id=?', r.version_id).status, 'draft');
  });

  await t.test('duplicar, archivar y lista', async () => {
    const copy = ok(await request('POST', `/apu/${analysis.id}/duplicate`, { code: 'APU-002' }, T), 'duplicar');
    assert.equal(copy.name, 'Losa de hormigón (copia)');
    assert.equal(get("SELECT COUNT(*) n FROM apu_resources r JOIN apu_versions v ON v.id=r.version_id WHERE v.analysis_id=?", copy.id).n, 4);
    ok(await request('POST', `/apu/${copy.id}/archive`, {}, T), 'archivar');
    const list = ok(await request('GET', '/apu?limit=50', null, T), 'lista');
    assert.deepEqual(list.map((x) => x.code), ['APU-001']);
    assert.ok(list[0].draft_id, 'muestra borrador pendiente');
    assert.equal(ok(await request('GET', '/apu?archived=1', null, T), 'archivados').length, 2);
  });

  await t.test('aislamiento', async () => {
    for (const [m, url, body] of [['GET', `/apu/${analysis.id}`], ['GET', `/apu/${analysis.id}/versions/${v1.id}`], ['PUT', `/apu/${analysis.id}`, { name: 'x' }],
      ['POST', `/apu/${analysis.id}/versions`, {}], ['POST', `/apu/${analysis.id}/reprice`, {}], ['POST', `/apu/${analysis.id}/duplicate`, { code: 'ROBO' }], ['POST', `/apu/${analysis.id}/archive`, {}]])
      assert.equal((await request(m, url, body, b.token)).status, 404, `${m} ${url}`);
    assert.equal(ok(await request('GET', '/apu', null, b.token), 'lista B').length, 0);
    assert.equal((await request('POST', '/apu/preview', { resources: [{ type: 'crew', crew_id: crew.id, description: 'X', unit: 'día', daily_cost: 1, yield_per_day: 1 }] }, b.token)).status, 404, 'cuadrilla ajena');
    assert.equal(get('SELECT COUNT(*) n FROM apu_analyses WHERE company_id=?', cidB).n, 0);
  });
});
