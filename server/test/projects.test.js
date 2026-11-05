import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'projects-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, run, all, insert, tx } = await import('../src/db.js');
const { rebuildLedger, post } = await import('../src/ledger.js');

function request(method, url, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' } });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; },
      writeHead(code, headers) { this.statusCode = code; Object.assign(this.headers, headers || {}); return this; },
      write(chunk) { this.body = (this.body || '') + chunk; return true; },
      end(chunk) { if (chunk) this.body = (this.body || '') + chunk; let data = null; try { data = JSON.parse(this.body); } catch {} resolve({ status: this.statusCode, data, headers: this.headers }); } });
    app.handle(req, res, reject);
  });
}
async function register(email, name) {
  const r = await request('POST', '/auth/register', { name: 'Admin', email, password: 'Strong-pass-22', company_name: name, accept_terms: true, demo: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const enable = (cid) => run("INSERT OR REPLACE INTO company_modules(company_id, module_key, enabled) VALUES(?, 'projects', 1)", cid);
const balanced = (cid) => {
  const t = get('SELECT ROUND(SUM(l.debit),2) d, ROUND(SUM(l.credit),2) c FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.company_id=?', cid);
  return Math.abs((t.d || 0) - (t.c || 0)) < 0.01;
};
const budget = (lines) => ({ chapters: [{ code: '01', name: 'Obra gris', lines }] });
const line = (code, quantity, unitCost, unitPrice, extra = {}) => ({ code, description: `Partida ${code}`, unit: 'm2', quantity, unit_cost: unitCost, unit_price: unitPrice, ...extra });

test('proyectos y presupuestos (NM3a)', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = await register('a@projects.test', 'Constructora A');
  const b = await register('b@projects.test', 'Constructora B');
  const cidA = a.user.company_id, cidB = b.user.company_id, T = a.token;
  const client = ok(await request('POST', '/contacts', { name: 'Cliente Obra', is_client: 1, id_type: 'RNC', identification: '131793916' }, T), 'cliente').id;
  const provider = ok(await request('POST', '/contacts', { name: 'Ferretería', is_client: 0, is_provider: 1, id_type: 'RNC', identification: '101010632' }, T), 'proveedor').id;
  const clientB = ok(await request('POST', '/contacts', { name: 'Cliente B', is_client: 1 }, b.token), 'cliente B').id;
  const category = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1', cidA).id;
  const bank = get("SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1", cidA).id;
  let project;

  await t.test('módulo apagado: 403; encendido solo para A', async () => {
    assert.equal((await request('GET', '/projects', null, T)).status, 403);
    assert.equal((await request('POST', '/projects', { code: 'P1', name: 'X' }, T)).status, 403);
    enable(cidA);
    assert.equal((await request('GET', '/projects', null, T)).status, 200);
    assert.equal((await request('GET', '/projects', null, b.token)).status, 403);
  });

  await t.test('crear: centro de costo propio y validaciones', async () => {
    project = ok(await request('POST', '/projects', { code: 'OB-01', name: 'Residencial Las Palmas', contact_id: client, start_date: '2026-01-01', end_date: '2026-12-31' }, T), 'crear');
    const cc = get('SELECT * FROM cost_centers WHERE id=? AND company_id=?', project.cost_center_id, cidA);
    assert.equal(cc.code, 'OB-01'); assert.equal(cc.active, 1);
    assert.equal(get("SELECT COUNT(*) n FROM project_budget_versions WHERE project_id=? AND status='draft'", project.id).n, 1);
    assert.equal((await request('POST', '/projects', { code: 'OB-01', name: 'Repetido' }, T)).status, 409);
    assert.equal((await request('POST', '/projects', { code: 'OB-02', name: 'X', contact_id: clientB }, T)).status, 404);
    assert.equal((await request('POST', '/projects', { code: 'OB-02', name: 'X', contact_id: provider }, T)).status, 400);
    assert.equal((await request('POST', '/projects', { code: 'OB-02', name: 'X', start_date: '2026-05-01', end_date: '2026-01-01' }, T)).status, 400);
    assert.equal((await request('POST', '/projects', { name: 'Sin código' }, T)).status, 400);
    assert.ok(get("SELECT 1 FROM audit_log WHERE company_id=? AND entity='project' AND action='project.created'", cidA));
  });

  let v1, v2;
  await t.test('versiones: borrador, aprobación, inmutabilidad, copia y comparación', async () => {
    v1 = get("SELECT id FROM project_budget_versions WHERE project_id=? AND version_no=1", project.id).id;
    assert.equal((await request('POST', `/projects/${project.id}/versions/${v1}/approve`, {}, T)).status, 400, 'sin partidas');
    const saved = ok(await request('PUT', `/projects/${project.id}/versions/${v1}`, budget([line('1.1', 100, 50, 80), line('1.2', 10, 1000, 1500)]), T), 'guardar v1');
    assert.equal(saved.total_cost, 15000); assert.equal(saved.total_price, 23000);
    const keys = saved.chapters[0].lines.map((l) => l.line_key);
    assert.equal(new Set(keys).size, 2);
    ok(await request('POST', `/projects/${project.id}/versions/${v1}/approve`, {}, T), 'aprobar v1');
    assert.equal(get('SELECT current_version_id FROM projects WHERE id=?', project.id).current_version_id, v1);
    assert.equal((await request('PUT', `/projects/${project.id}/versions/${v1}`, budget([line('1.1', 1, 1, 1)]), T)).status, 409, 'aprobada inmutable');
    const created = ok(await request('POST', `/projects/${project.id}/versions`, {}, T), 'v2');
    v2 = created.id;
    assert.equal(created.version_no, 2);
    assert.deepEqual(created.chapters[0].lines.map((l) => l.line_key).sort(), [...keys].sort(), 'v2 conserva line_key');
    assert.equal((await request('POST', `/projects/${project.id}/versions`, {}, T)).status, 409, 'un solo borrador');
    const [l11] = created.chapters[0].lines;
    ok(await request('PUT', `/projects/${project.id}/versions/${v2}`, budget([{ ...l11, quantity: 120 }, line('1.3', 5, 200, 300)]), T), 'editar v2');
    assert.equal((await request('POST', `/projects/${project.id}/versions/${v2}/approve`, {}, T)).status, 400, 'motivo obligatorio');
    ok(await request('POST', `/projects/${project.id}/versions/${v2}/approve`, { reason: 'Ampliación del alcance' }, T), 'aprobar v2');
    assert.equal(get('SELECT status FROM project_budget_versions WHERE id=?', v1).status, 'superseded');
    assert.equal(get('SELECT current_version_id FROM projects WHERE id=?', project.id).current_version_id, v2);
    const cmp = ok(await request('GET', `/projects/${project.id}/versions/compare?a=${v1}&b=${v2}`, null, T), 'comparar');
    assert.deepEqual(cmp.changes.map((c) => c.type).sort(), ['added', 'changed', 'removed']);
    assert.equal(cmp.changes.find((c) => c.type === 'changed').b.quantity, 120);
  });

  await t.test('costo real sin duplicar: compra con el centro de costo del proyecto', async () => {
    const entriesBefore = get('SELECT COUNT(*) n FROM journal_entries WHERE company_id=?', cidA).n;
    ok(await request('PUT', `/projects/${project.id}`, { status: 'active' }, T), 'activar');
    const bill = ok(await request('POST', '/purchases/bill', { contact_id: provider, cost_center_id: project.cost_center_id, lines: [{ category_id: category, description: 'Cemento', quantity: 1, price: 2500 }] }, T), 'compra');
    assert.equal(get('SELECT COUNT(*) n FROM journal_entries WHERE company_id=?', cidA).n, entriesBefore + 1, 'un solo asiento');
    const s = ok(await request('GET', `/projects/${project.id}/summary`, null, T), 'resumen');
    assert.equal(s.actual_cost, 2500);
    assert.equal(s.budget_cost, round(120 * 50 + 5 * 200));
    assert.ok(balanced(cidA));
    t.diagnostic(`factura ${bill.id}`);
  });

  await t.test('compromiso → devengado → pagado; facturado al cliente', async () => {
    const po = ok(await request('POST', '/purchases/purchase_order', { contact_id: provider, cost_center_id: project.cost_center_id, lines: [{ category_id: category, quantity: 1, price: 4000 }] }, T), 'orden');
    let s = ok(await request('GET', `/projects/${project.id}/summary`, null, T), 'resumen');
    assert.equal(s.committed, 4000); assert.equal(s.actual_cost, 2500);
    const bill = ok(await request('POST', '/purchases/bill', { contact_id: provider, source_id: po.id, cost_center_id: project.cost_center_id, lines: [{ category_id: category, quantity: 1, price: 4000 }] }, T), 'facturar orden');
    s = ok(await request('GET', `/projects/${project.id}/summary`, null, T), 'resumen');
    assert.equal(s.committed, 0); assert.equal(s.actual_cost, 6500);
    ok(await request('POST', '/payments/out', { contact_id: provider, account_id: bank, allocations: [{ doc_id: bill.id, amount: 1000 }] }, T), 'pago');
    s = ok(await request('GET', `/projects/${project.id}/summary?detail=1`, null, T), 'resumen');
    assert.equal(s.paid, 1000);
    const inv = ok(await request('POST', '/sales/invoice', { contact_id: client, cost_center_id: project.cost_center_id, lines: [{ description: 'Valuación 1', quantity: 1, price: 10000 }] }, T), 'factura venta');
    ok(await request('POST', '/sales/credit_note', { contact_id: client, related_id: inv.id, cost_center_id: project.cost_center_id, lines: [{ description: 'Ajuste', quantity: 1, price: 1000 }] }, T), 'nota de crédito');
    s = ok(await request('GET', `/projects/${project.id}/summary?detail=1`, null, T), 'resumen');
    const invTotal = get('SELECT total FROM sales_docs WHERE id=?', inv.id).total;
    const cnTotal = get("SELECT total FROM sales_docs WHERE related_id=? AND doc_type='credit_note'", inv.id).total;
    assert.equal(s.invoiced, round(invTotal - cnTotal));
    assert.ok(s.detail.actual_cost.length >= 2 && s.detail.paid.length === 1 && s.detail.invoiced.length === 2);
    // Un saldo de apertura con el mismo centro de costo no cuenta como facturado.
    tx(() => {
      const batch = insert('opening_balance_batches', { company_id: cidA, kind: 'receivable', cut_off_date: '2026-01-01', control_account_id: get("SELECT id FROM accounts WHERE company_id=? AND system_key='receivable'", cidA).id, counter_account_id: get("SELECT id FROM accounts WHERE company_id=? AND system_key='opening'", cidA).id, status: 'confirmed' });
      insert('sales_docs', { company_id: cidA, doc_type: 'invoice', number: 'SI-X', contact_id: client, date: '2026-01-01', status: 'open', subtotal: 999, total: 999, paid: 0, opening_batch_id: batch, cost_center_id: project.cost_center_id });
    });
    assert.equal(ok(await request('GET', `/projects/${project.id}/summary`, null, T), 'resumen').invoiced, s.invoiced);
    assert.ok(balanced(cidA));
  });

  await t.test('avance físico ponderado por costo', async () => {
    const lines = ok(await request('GET', `/projects/${project.id}/versions/${v2}`, null, T), 'v2').chapters[0].lines;
    const big = lines.find((l) => l.code === '1.1'), small = lines.find((l) => l.code === '1.3');
    ok(await request('POST', `/projects/${project.id}/progress`, { line_key: big.line_key, date: '2026-03-01', physical_pct: 20 }, T), 'avance 1');
    ok(await request('POST', `/projects/${project.id}/progress`, { line_key: big.line_key, date: '2026-04-01', physical_pct: 50 }, T), 'avance 2');
    ok(await request('POST', `/projects/${project.id}/progress`, { line_key: small.line_key, date: '2026-04-01', physical_pct: 100 }, T), 'avance 3');
    const s = ok(await request('GET', `/projects/${project.id}/summary`, null, T), 'resumen');
    assert.equal(s.physical_progress, round((50 * big.total_cost + 100 * small.total_cost) / (big.total_cost + small.total_cost)));
    assert.equal((await request('POST', `/projects/${project.id}/progress`, { line_key: 'no-existe', date: '2026-04-01', physical_pct: 10 }, T)).status, 400);
    assert.equal((await request('POST', `/projects/${project.id}/progress`, { line_key: big.line_key, date: '2026-04-01', physical_pct: 101 }, T)).status, 400);
    const list = ok(await request('GET', '/projects?limit=10', null, T), 'lista');
    const row = list.find((p) => p.id === project.id);
    assert.equal(row.physical_progress, s.physical_progress); assert.equal(row.actual_cost, s.actual_cost); assert.equal(row.budget_cost, s.budget_cost);
  });

  await t.test('reconstrucción del libro: el resumen no cambia', async () => {
    const before = ok(await request('GET', `/projects/${project.id}/summary`, null, T), 'antes');
    tx(() => rebuildLedger(cidA));
    assert.deepEqual(ok(await request('GET', `/projects/${project.id}/summary`, null, T), 'después'), before);
  });

  await t.test('cierre: centro de costo inactivo, protegido y sin imputaciones nuevas', async () => {
    const oldBill = get("SELECT id FROM purchase_docs WHERE company_id=? AND cost_center_id=? AND doc_type='bill' AND paid=0 LIMIT 1", cidA, project.cost_center_id);
    assert.equal((await request('PUT', `/projects/${project.id}`, { status: 'planning' }, T)).status, 400, 'transición inválida');
    ok(await request('PUT', `/projects/${project.id}`, { status: 'completed' }, T), 'completar');
    assert.equal(get('SELECT active FROM cost_centers WHERE id=?', project.cost_center_id).active, 0);
    assert.ok(get('SELECT end_date_actual FROM projects WHERE id=?', project.id).end_date_actual);
    assert.equal((await request('PUT', `/projects/${project.id}`, { status: 'active' }, T)).status, 400, 'estado final');
    assert.equal((await request('POST', '/purchases/bill', { contact_id: provider, cost_center_id: project.cost_center_id, lines: [{ category_id: category, quantity: 1, price: 10 }] }, T)).status, 400);
    assert.equal((await request('POST', '/sales/invoice', { contact_id: client, cost_center_id: project.cost_center_id, lines: [{ description: 'X', quantity: 1, price: 10 }] }, T)).status, 400);
    assert.equal((await request('POST', '/payments/out', { contact_id: provider, account_id: bank, cost_center_id: project.cost_center_id, allocations: [{ category_id: category, amount: 5 }] }, T)).status, 400);
    assert.equal((await request('PUT', `/cost-centers/${project.cost_center_id}`, { name: 'Renombrado' }, T)).status, 409);
    assert.equal((await request('DELETE', `/cost-centers/${project.cost_center_id}`, null, T)).status, 409);
    if (oldBill) ok(await request('POST', `/purchases/bill/${oldBill.id}/void`, { reason: 'Prueba' }, T), 'anular documento antiguo');
    assert.equal((await request('POST', `/projects/${project.id}/progress`, { line_key: 'x', date: '2026-05-01', physical_pct: 1 }, T)).status, 409);
    assert.equal((await request('PUT', `/projects/${project.id}`, { code: 'OTRO' }, T)).status, 400, 'código fijo');
    ok(await request('POST', `/projects/${project.id}/archive`, {}, T), 'archivar');
    assert.ok(!ok(await request('GET', '/projects', null, T), 'lista').some((p) => p.id === project.id));
    assert.ok(ok(await request('GET', '/projects?archived=1', null, T), 'archivados').some((p) => p.id === project.id));
    assert.ok(balanced(cidA));
  });

  await t.test('aislamiento y permisos', async () => {
    enable(cidB);
    for (const [method, url, body] of [['GET', `/projects/${project.id}`], ['GET', `/projects/${project.id}/summary`], ['GET', `/projects/${project.id}/versions/${v2}`],
      ['PUT', `/projects/${project.id}`, { name: 'Robado' }], ['POST', `/projects/${project.id}/versions`, {}], ['POST', `/projects/${project.id}/progress`, { line_key: 'x', date: '2026-01-01', physical_pct: 1 }],
      ['GET', `/projects/${project.id}/versions/compare?a=${v1}&b=${v2}`], ['POST', `/projects/${project.id}/archive`, {}]])
      assert.equal((await request(method, url, body, b.token)).status, 404, `${method} ${url}`);
    assert.equal(ok(await request('GET', '/projects', null, b.token), 'lista B').length, 0);
    const userA = get('SELECT id FROM users WHERE company_id=? LIMIT 1', cidA).id;
    assert.equal((await request('POST', '/projects', { code: 'B-1', name: 'X', manager_user_id: userA }, b.token)).status, 404);
    // Rol sin permiso y rol de solo lectura
    const readOnly = get("SELECT id FROM role_profiles WHERE company_id=? AND name='Solo lectura'", cidA)?.id;
    const seller = get("SELECT id FROM role_profiles WHERE company_id=? AND name='Vendedor'", cidA)?.id;
    if (readOnly && seller) {
      run('UPDATE plans SET max_users=NULL');
      const mk = async (email, profileId) => {
        const r = ok(await request('POST', '/users', { name: email, email, password: 'Strong-pass-22', role: 'user', profile_id: profileId }, T), `usuario ${email}`);
        run("UPDATE users SET email_verified_at=datetime('now') WHERE id=?", r.id);
        return ok(await request('POST', '/auth/login', { email, password: 'Strong-pass-22' }), `login ${email}`).token;
      };
      const ro = await mk('ro@projects.test', readOnly), sl = await mk('seller@projects.test', seller);
      assert.equal((await request('GET', '/projects', null, ro)).status, 200);
      assert.equal((await request('POST', '/projects', { code: 'RO', name: 'X' }, ro)).status, 403);
      assert.equal((await request('GET', '/projects', null, sl)).status, 403);
    } else t.diagnostic('perfiles de sistema no encontrados: se omite la parte de roles');
  });

  await t.test('rendimiento: 2.000 partidas y 5.000 líneas de asiento', async () => {
    const big = ok(await request('POST', '/projects', { code: 'PERF', name: 'Rendimiento' }, T), 'crear');
    const vid = get('SELECT id FROM project_budget_versions WHERE project_id=?', big.id).id;
    const lines = Array.from({ length: 2000 }, (_, i) => line(`L${i}`, 1 + (i % 7), 10, 15));
    ok(await request('PUT', `/projects/${big.id}/versions/${vid}`, budget(lines), T), 'guardar 2000');
    ok(await request('POST', `/projects/${big.id}/versions/${vid}/approve`, {}, T), 'aprobar');
    const account = get("SELECT id FROM accounts WHERE company_id=? AND type='expense' AND is_group=0 LIMIT 1", cidA).id;
    const counter = get("SELECT id FROM accounts WHERE company_id=? AND system_key='payable'", cidA).id;
    tx(() => {
      for (let i = 0; i < 2500; i++) {
        const e = insert('journal_entries', { company_id: cidA, date: '2026-06-01', description: 'perf', ref_type: 'manual' });
        insert('journal_lines', { entry_id: e, account_id: account, debit: 1, credit: 0, cost_center_id: big.cost_center_id });
        insert('journal_lines', { entry_id: e, account_id: counter, debit: 0, credit: 1, cost_center_id: big.cost_center_id });
      }
    });
    const start = performance.now();
    const s = ok(await request('GET', `/projects/${big.id}/summary`, null, T), 'resumen');
    const ms = performance.now() - start;
    assert.equal(s.actual_cost, 2500);
    assert.ok(ms < 500, `resumen en ${Math.round(ms)} ms`);
  });
});
const round = (n) => Math.round(n * 100) / 100;
