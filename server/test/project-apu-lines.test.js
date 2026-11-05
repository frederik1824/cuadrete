import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'nm5-'));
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
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const enable = (cid, key) => run('INSERT OR REPLACE INTO company_modules(company_id, module_key, enabled) VALUES(?, ?, 1)', cid, key);

test('NM5: APU en partidas e imputación de compras por partida', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const reg = async (email, name) => ok(await request('POST', '/auth/register', { name: 'Admin', email, password: 'Strong-pass-22', company_name: name, accept_terms: true, demo: true }), 'registro');
  const a = await reg('a@nm5.test', 'A'), b = await reg('b@nm5.test', 'B');
  const T = a.token, cid = a.user.company_id;
  enable(cid, 'projects'); enable(cid, 'apu'); enable(b.user.company_id, 'apu'); enable(b.user.company_id, 'projects');
  const provider = ok(await request('POST', '/contacts', { name: 'Ferretería', is_client: 0, is_provider: 1 }, T), 'proveedor').id;
  const category = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1', cid).id;
  // APU aprobado: directo 1000, indirectos 10 %, administración 5 %, utilidad 10 % sobre subtotal
  const apu = ok(await request('POST', '/apu', { code: 'APU-1', name: 'Muro de block', unit: 'm²', indirect_pct: 10, admin_pct: 5, profit_pct: 10,
    resources: [{ type: 'material', description: 'Block', unit: 'ud', quantity: 10, unit_cost: 100 }] }, T), 'apu');
  const apuV1 = get("SELECT * FROM apu_versions WHERE analysis_id=? AND version_no=1", apu.id);
  const project = ok(await request('POST', '/projects', { code: 'P-1', name: 'Casa' }, T), 'proyecto');
  const draft = get("SELECT id FROM project_budget_versions WHERE project_id=?", project.id).id;
  const budget = (lines) => ({ chapters: [{ code: '01', name: 'Muros', lines }] });

  await t.test('solo APU aprobados; copia costo sin utilidad y precio', async () => {
    assert.equal((await request('PUT', `/projects/${project.id}/versions/${draft}`, budget([{ code: '1', description: 'Muro', unit: 'm²', quantity: 10, unit_cost: 0, unit_price: 0, apu_version_id: apuV1.id }]), T)).status, 400, 'borrador del APU');
    ok(await request('POST', `/apu/${apu.id}/versions/${apuV1.id}/approve`, {}, T), 'aprobar APU');
    const saved = ok(await request('PUT', `/projects/${project.id}/versions/${draft}`, budget([
      { code: '1', description: 'Muro', unit: 'm²', quantity: 10, unit_cost: 1, unit_price: 1, apu_version_id: apuV1.id },
      { code: '2', description: 'Limpieza', unit: 'gl', quantity: 1, unit_cost: 500, unit_price: 700 }]), T), 'presupuesto');
    const [wall, clean] = saved.chapters[0].lines;
    assert.equal(wall.unit_cost, 1150, 'directo + indirectos + administración'); assert.equal(wall.unit_price, 1265, 'precio del APU');
    assert.equal(wall.total_cost, 11500); assert.equal(wall.apu_code, 'APU-1'); assert.equal(wall.apu_version_no, 1);
    assert.equal(clean.unit_cost, 500, 'partida sin APU conserva lo escrito');
    assert.equal(saved.total_cost, 12000);
  });

  await t.test('APU de otra empresa o módulo apagado', async () => {
    const foreign = ok(await request('POST', '/apu', { code: 'X', name: 'Ajeno', unit: 'u', resources: [{ type: 'material', description: 'X', unit: 'u', quantity: 1, unit_cost: 1 }] }, b.token), 'apu B');
    const foreignV = get('SELECT id FROM apu_versions WHERE analysis_id=?', foreign.id).id;
    assert.equal((await request('PUT', `/projects/${project.id}/versions/${draft}`, budget([{ code: '1', description: 'M', unit: 'u', quantity: 1, unit_cost: 0, unit_price: 0, apu_version_id: foreignV }]), T)).status, 404);
    run("UPDATE company_modules SET enabled=0 WHERE company_id=? AND module_key='apu'", cid);
    assert.equal((await request('PUT', `/projects/${project.id}/versions/${draft}`, budget([{ code: '1', description: 'M', unit: 'u', quantity: 1, unit_cost: 0, unit_price: 0, apu_version_id: apuV1.id }]), T)).status, 403);
    run("UPDATE company_modules SET enabled=1 WHERE company_id=? AND module_key='apu'", cid);
    ok(await request('PUT', `/projects/${project.id}/versions/${draft}`, budget([
      { code: '1', description: 'Muro', unit: 'm²', quantity: 10, unit_cost: 0, unit_price: 0, apu_version_id: apuV1.id },
      { code: '2', description: 'Limpieza', unit: 'gl', quantity: 1, unit_cost: 500, unit_price: 700 }]), T), 'restaurar');
  });

  let keys;
  await t.test('un cambio del APU no altera el presupuesto aprobado; la v2 conserva el vínculo', async () => {
    ok(await request('POST', `/projects/${project.id}/versions/${draft}/approve`, {}, T), 'aprobar presupuesto');
    const apuV2 = ok(await request('POST', `/apu/${apu.id}/versions`, {}, T), 'apu v2');
    ok(await request('PUT', `/apu/${apu.id}/versions/${apuV2.id}`, { resources: [{ type: 'material', description: 'Block', unit: 'ud', quantity: 10, unit_cost: 200 }] }, T), 'subir');
    ok(await request('POST', `/apu/${apu.id}/versions/${apuV2.id}/approve`, { reason: 'Sube el block' }, T), 'aprobar apu v2');
    const v1 = ok(await request('GET', `/projects/${project.id}/versions/${draft}`, null, T), 'v1');
    assert.equal(v1.chapters[0].lines[0].unit_cost, 1150, 'aprobado intacto');
    assert.equal(v1.chapters[0].lines[0].apu_current_version_id, apuV2.id, 'avisa que hay versión más nueva');
    const p2 = ok(await request('POST', `/projects/${project.id}/versions`, {}, T), 'presupuesto v2');
    assert.equal(p2.chapters[0].lines[0].apu_version_id, apuV1.id, 'la copia conserva el vínculo');
    keys = v1.chapters[0].lines.map((l) => l.line_key);
  });

  await t.test('compras imputadas por partida; informe con «Sin partida»', async () => {
    ok(await request('PUT', `/projects/${project.id}`, { status: 'active' }, T), 'activar');
    const cc = project.cost_center_id;
    const lines = ok(await request('GET', `/projects/cost-center/${cc}/lines`, null, T), 'partidas del centro de costo');
    assert.deepEqual(lines.lines.map((l) => l.line_key), keys);
    const bill = ok(await request('POST', '/purchases/bill', { contact_id: provider, cost_center_id: cc, lines: [
      { category_id: category, description: 'Block', quantity: 1, price: 3000, project_line_key: keys[0] },
      { category_id: category, description: 'Escoba', quantity: 1, price: 200, project_line_key: keys[1] },
      { category_id: category, description: 'Varios', quantity: 1, price: 100 }] }, T), 'compra');
    assert.deepEqual(get('SELECT GROUP_CONCAT(COALESCE(project_line_key,\'-\')) k FROM purchase_doc_lines WHERE doc_id=?', bill.id).k.split(','), [keys[0], keys[1], '-']);
    assert.equal((await request('POST', '/purchases/bill', { contact_id: provider, cost_center_id: cc, lines: [{ category_id: category, quantity: 1, price: 1, project_line_key: 'no-existe' }] }, T)).status, 400);
    assert.equal((await request('POST', '/purchases/bill', { contact_id: provider, lines: [{ category_id: category, quantity: 1, price: 1, project_line_key: keys[0] }] }, T)).status, 400, 'sin centro de costo de proyecto');
    const r = ok(await request('GET', `/projects/${project.id}/lines-report`, null, T), 'informe');
    assert.deepEqual(r.rows.map((x) => x.actual_cost), [3000, 200]);
    assert.equal(r.rows[0].variance, 3000 - 11500); assert.equal(r.rows[1].consumed_pct, 40);
    assert.equal(r.assigned, 3200); assert.equal(r.actual_cost, 3300); assert.equal(r.unassigned, 100);
    // Editar la compra y quitar la partida actualiza el informe; anularla la saca.
    ok(await request('PUT', `/purchases/bill/${bill.id}`, { contact_id: provider, cost_center_id: cc, lines: [{ category_id: category, description: 'Block', quantity: 1, price: 3000 }] }, T), 'editar');
    assert.equal(ok(await request('GET', `/projects/${project.id}/lines-report`, null, T), 'informe').assigned, 0);
  });

  await t.test('aislamiento', async () => {
    assert.equal((await request('GET', `/projects/${project.id}/lines-report`, null, b.token)).status, 404);
    assert.equal((await request('GET', `/projects/cost-center/${project.cost_center_id}/lines`, null, b.token)).status, 404);
  });
});
