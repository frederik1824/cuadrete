import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'company-modules-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.PLATFORM_ADMIN_EMAILS = '';
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { CONTRACTABLE_MODULES, companyModules, requireModule } = await import('../src/modules.js');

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
  const response = await request('POST', '/auth/register', { name: 'Admin', email, password: 'Strong-pass-22', company_name: name, accept_terms: true, demo: true });
  assert.equal(response.status, 201);
  return response.data;
}
// requireModule sin Express: devuelve el error pasado a next() o null si deja pasar.
const gate = (mw, cid) => new Promise((resolve) => mw({ cid }, {}, (error) => resolve(error || null)));

test('módulos contratados por empresa', async (t) => {
  t.after(() => { delete process.env.PLATFORM_ADMIN_EMAILS; rmSync(dir, { recursive: true, force: true }); });
  const root = await register('root@modules.test', 'Plataforma');
  const a = await register('a@modules.test', 'Empresa A');
  const b = await register('b@modules.test', 'Empresa B');
  process.env.PLATFORM_ADMIN_EMAILS = 'root@modules.test';
  run('UPDATE sessions SET mfa_verified_at=? WHERE token_hash=?', new Date().toISOString(), hashToken(root.token));
  const cidA = a.user.company_id, cidB = b.user.company_id;
  const keys = CONTRACTABLE_MODULES.map((m) => m.key);

  await t.test('sin filas todo está apagado', () => {
    assert.deepEqual(companyModules(cidA), Object.fromEntries(keys.map((k) => [k, false])));
  });

  await t.test('requireModule: apagado, aislamiento, varias claves y clave desconocida', async () => {
    const projects = requireModule('projects');
    const denied = await gate(projects, cidA);
    assert.equal(denied.status, 403);
    assert.match(denied.message, /Módulo no contratado: Proyectos y presupuestos/);
    run("INSERT INTO company_modules(company_id, module_key, enabled) VALUES(?, 'projects', 1)", cidA);
    assert.equal(await gate(projects, cidA), null);
    assert.equal((await gate(projects, cidB)).status, 403);
    const hospitality = requireModule('hospitality_restaurant', 'hospitality_bar');
    assert.equal((await gate(hospitality, cidA)).status, 403);
    run("INSERT INTO company_modules(company_id, module_key, enabled) VALUES(?, 'hospitality_bar', 1)", cidA);
    assert.equal(await gate(hospitality, cidA), null);
    assert.throws(() => requireModule('inventado'), /módulo desconocido/);
    assert.throws(() => requireModule(), /módulo desconocido/);
    run('DELETE FROM company_modules');
  });

  await t.test('plataforma: acceso, cambios auditados y validaciones', async () => {
    assert.ok([401, 403].includes((await request('GET', `/platform/companies/${cidA}/modules`, undefined, a.token)).status));
    assert.ok([401, 403].includes((await request('PUT', `/platform/companies/${cidA}/modules`, { module_key: 'projects', enabled: true }, a.token)).status));
    const listed = await request('GET', `/platform/companies/${cidA}/modules`, undefined, root.token);
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.data.modules.map((m) => [m.key, m.enabled]), keys.map((k) => [k, false]));
    const on = await request('PUT', `/platform/companies/${cidA}/modules`, { module_key: 'apu', enabled: true, notes: 'Contrato 2026' }, root.token);
    assert.equal(on.status, 200);
    const apu = on.data.modules.find((m) => m.key === 'apu');
    assert.equal(apu.enabled, true); assert.equal(apu.updated_by, 'root@modules.test'); assert.ok(apu.updated_at);
    const audited = get("SELECT detail FROM platform_audit WHERE action='platform.modules.updated' AND target_company_id=? ORDER BY id DESC", cidA);
    assert.deepEqual(JSON.parse(audited.detail), { module_key: 'apu', from: false, to: true, notes: 'Contrato 2026' });
    assert.equal((await request('PUT', `/platform/companies/${cidA}/modules`, { module_key: 'apu', enabled: false }, root.token)).status, 200);
    assert.deepEqual(JSON.parse(get("SELECT detail FROM platform_audit WHERE action='platform.modules.updated' ORDER BY id DESC").detail), { module_key: 'apu', from: true, to: false, notes: null });
    assert.equal((await request('PUT', `/platform/companies/${cidA}/modules`, { module_key: 'nomina', enabled: true }, root.token)).status, 400);
    assert.equal((await request('PUT', `/platform/companies/${cidA}/modules`, { module_key: 'apu', enabled: 'si' }, root.token)).status, 400);
    assert.equal((await request('PUT', `/platform/companies/${cidA}/modules`, { module_key: 'apu', enabled: true, notes: 'x'.repeat(501) }, root.token)).status, 400);
    assert.equal((await request('GET', '/platform/companies/999999/modules', undefined, root.token)).status, 404);
    assert.equal((await request('PUT', '/platform/companies/999999/modules', { module_key: 'apu', enabled: true }, root.token)).status, 404);
    assert.equal(get('SELECT COUNT(*) n FROM company_modules WHERE company_id=?', cidB).n, 0);
  });

  await t.test('la sesión expone los módulos y refleja los cambios', async () => {
    assert.equal((await request('PUT', `/platform/companies/${cidA}/modules`, { module_key: 'projects', enabled: true }, root.token)).status, 200);
    const me = await request('GET', '/auth/me', undefined, a.token);
    assert.equal(me.status, 200);
    assert.deepEqual(me.data.company.modules, { projects: true, apu: false, hospitality_restaurant: false, hospitality_bar: false });
    assert.equal((await request('GET', '/auth/me', undefined, b.token)).data.company.modules.projects, false);
  });

  await t.test('independiente del modo, del plan y de la suscripción', async () => {
    const before = companyModules(cidA);
    run("UPDATE companies SET ui_mode='simple' WHERE id=?", cidA);
    const plan = get("SELECT id FROM plans WHERE code<>(SELECT p.code FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.company_id=?) AND active=1 LIMIT 1", cidA);
    assert.equal((await request('PUT', `/platform/companies/${cidA}/subscription`, { plan_id: plan.id, status: 'suspended' }, root.token)).status, 200);
    assert.equal((await request('PUT', `/platform/companies/${cidA}/subscription`, { plan_id: plan.id, status: 'active' }, root.token)).status, 200);
    assert.deepEqual(companyModules(cidA), before);
  });

  await t.test('la purga de la empresa elimina sus módulos', async () => {
    assert.equal((await request('PUT', `/platform/companies/${cidB}/modules`, { module_key: 'apu', enabled: true }, root.token)).status, 200);
    run("UPDATE subscriptions SET status='canceled' WHERE company_id=?", cidB);
    const purge = await request('POST', `/platform/companies/${cidB}/purge`, { confirm: `ELIMINAR EMPRESA ${cidB}` }, root.token);
    assert.equal(purge.status, 200);
    assert.equal(get('SELECT COUNT(*) n FROM company_modules WHERE company_id=?', cidB).n, 0);
  });
});
