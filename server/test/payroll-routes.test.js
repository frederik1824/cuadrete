import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
const dir = mkdtempSync(path.join(tmpdir(), 'payroll-routes-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
const { app } = await import('../src/index.js');
const { db, get, all, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { rebuildLedger } = await import('../src/ledger.js');
let remote = 0;
function request(method, url, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) }, socket: { remoteAddress: `127.3.${Math.floor(++remote / 250)}.${remote % 250 + 1}` }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s) { this.statusCode = s; }, write() {}, end(chunk) { const raw = String(chunk || 'null'); let data; try { data = JSON.parse(raw); } catch { data = raw; } resolve({ status: this.statusCode, data, headers: this.headers }); } });
    app.handle(req, res, reject);
  });
}
async function register(key) {
  const r = await request('POST', '/auth/register', '', { name: `Admin ${key}`, email: `payroll-${key}@test.local`, password: 'Secret-test-123', company_name: `Empresa ${key}`, accept_terms: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { ...r.data, cid: r.data.user.company_id };
}
function session(a, permissions, suffix) {
  const profile = insert('role_profiles', { company_id: a.cid, name: suffix, permissions: JSON.stringify(permissions) });
  const user = insert('users', { company_id: a.cid, name: suffix, email: `${suffix}@payroll.local`, password_hash: 'x', role: 'user', profile_id: profile });
  const token = `payroll-${suffix}`;
  insert('sessions', { token: hashToken(token), token_hash: hashToken(token), user_id: user });
  return token;
}
const employeeBody = (extra = {}) => ({ first_name: 'Ana', last_name: 'Pérez', identification_type: 'Pasaporte', identification: 'PA123456', job_title: 'Cajera', hire_date: '2020-01-15', salary_monthly: 40000, ...extra });

test('nómina: aislamiento entre empresas, permisos, validación y asientos atómicos', async (t) => {
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const a = await register('a'), b = await register('b');

  // Cada rutas con identificador responde 404 a otra empresa y no filtra datos.
  const emp = await request('POST', '/payroll/employees', a.token, employeeBody());
  assert.equal(emp.status, 201, JSON.stringify(emp.data));
  const period = await request('POST', '/payroll/periods', a.token, { name: 'Quincena 1', start_date: '2026-01-01', end_date: '2026-01-15' });
  assert.equal(period.status, 201, JSON.stringify(period.data));
  const novelty = await request('POST', '/payroll/novelties', a.token, { employee_id: emp.data.id, type: 'bonus', amount: 500 });
  assert.equal(novelty.status, 201, JSON.stringify(novelty.data));
  const vacation = await request('POST', '/payroll/vacations', a.token, { employee_id: emp.data.id, year: 2026, days_taken: 5 });
  const leave = await request('POST', '/payroll/leaves', a.token, { employee_id: emp.data.id, type: 'medica', start_date: '2026-02-01', end_date: '2026-02-03', days: 3 });
  const doc = await request('POST', '/payroll/documents', a.token, { employee_id: emp.data.id, title: 'Contrato', document_type: 'contrato' });
  for (const response of [vacation, leave, doc]) assert.equal(response.status, 201, JSON.stringify(response.data));

  const crossed = [
    ['GET', `/payroll/employees/${emp.data.id}`], ['PUT', `/payroll/employees/${emp.data.id}`, { job_title: 'Robado' }], ['DELETE', `/payroll/employees/${emp.data.id}`],
    ['GET', `/payroll/periods/${period.data.id}`], ['POST', `/payroll/periods/${period.data.id}/generate`, {}], ['POST', `/payroll/periods/${period.data.id}/approve`, {}],
    ['POST', `/payroll/periods/${period.data.id}/unapprove`, {}], ['DELETE', `/payroll/periods/${period.data.id}`],
    ['GET', `/payroll/periods/${period.data.id}/bank-file`], ['GET', `/payroll/periods/${period.data.id}/tss-report`],
    ['DELETE', `/payroll/novelties/${novelty.data.id}`], ['DELETE', `/payroll/vacations/${vacation.data.id}`],
    ['DELETE', `/payroll/leaves/${leave.data.id}`], ['DELETE', `/payroll/documents/${doc.data.id}`],
    ['POST', '/payroll/novelties', { employee_id: emp.data.id, type: 'bonus', amount: 1 }],
    ['POST', '/payroll/vacations', { employee_id: emp.data.id }], ['POST', '/payroll/leaves', { employee_id: emp.data.id, start_date: '2026-01-01', end_date: '2026-01-02' }],
    ['POST', '/payroll/documents', { employee_id: emp.data.id, title: 'X' }], ['POST', '/payroll/settlements', { employee_id: emp.data.id }],
  ];
  for (const [method, url, body] of crossed) {
    const response = await request(method, url, b.token, body);
    assert.ok([403, 404].includes(response.status), `${method} ${url}: ${response.status}`);
    assert.doesNotMatch(JSON.stringify(response.data), /Pérez|Cajera|Quincena/);
  }
  assert.equal((await request('POST', '/payroll/novelties', b.token, { employee_id: emp.data.id, period_id: period.data.id, type: 'bonus', amount: 1 })).status, 404);
  const own = await request('POST', '/payroll/employees', b.token, employeeBody({ identification: 'PB999999' }));
  assert.equal((await request('POST', '/payroll/novelties', b.token, { employee_id: own.data.id, period_id: period.data.id, type: 'bonus', amount: 1 })).status, 404, 'el período de otra empresa no se puede referenciar');
  assert.equal(get('SELECT job_title FROM employees WHERE id=?', emp.data.id).job_title, 'Cajera');

  // Permisos: sin módulo y solo lectura no escriben; el perfil «Solo lectura» no ve nómina.
  const none = session(a, {}, 'payroll-none'), reader = session(a, { payroll: 'read' }, 'payroll-reader');
  assert.equal((await request('GET', '/payroll/employees', none)).status, 403);
  assert.equal((await request('GET', '/payroll/employees', reader)).status, 200);
  assert.equal((await request('POST', '/payroll/employees', reader, employeeBody({ identification: 'PA777777' }))).status, 403);
  const readOnlyProfile = JSON.parse(get("SELECT permissions FROM role_profiles WHERE company_id=? AND name='Solo lectura'", a.cid)?.permissions || '{}');
  assert.notEqual(readOnlyProfile.payroll, 'read', 'Solo lectura no incluye sueldos');

  // Validación en servidor: listas cerradas, importes y fechas.
  for (const body of [
    employeeBody({ identification: 'PA1', payment_frequency: 'diaria' }), employeeBody({ identification: 'PA2', status: 'x' }),
    employeeBody({ identification: 'PA3', salary_monthly: -5 }), employeeBody({ identification: 'PA4', salary_monthly: 1e12 }),
    employeeBody({ identification: 'PA5', hire_date: '2026-02-31' }), employeeBody({ identification: 'PA6', salary_monthly: 'abc' }),
  ]) assert.equal((await request('POST', '/payroll/employees', a.token, body)).status, 400, JSON.stringify(body));
  for (const body of [
    { employee_id: emp.data.id, type: 'regalo', amount: 1 }, { employee_id: emp.data.id, type: 'bonus', amount: -1 },
    { employee_id: emp.data.id, type: 'bonus', amount: Infinity }, { employee_id: emp.data.id, type: 'overtime_35', hours: 99999 },
  ]) assert.equal((await request('POST', '/payroll/novelties', a.token, body)).status, 400, JSON.stringify(body));
  assert.equal((await request('POST', '/payroll/periods', a.token, { name: 'Mala', start_date: '2026-02-10', end_date: '2026-02-01' })).status, 400);
  assert.equal((await request('POST', '/payroll/periods', a.token, { name: 'Mala', frequency: 'diaria', start_date: '2026-02-01', end_date: '2026-02-05' })).status, 400);
  assert.equal((await request('POST', '/payroll/leaves', a.token, { employee_id: emp.data.id, type: 'otra', start_date: '2026-03-05', end_date: '2026-03-01' })).status, 400);

  // La liquidación se calcula en el servidor: los importes enviados se ignoran.
  const settled = await request('POST', '/payroll/settlements', a.token, { employee_id: emp.data.id, termination_date: '2026-03-01', reason: 'desahucio_empleador', total_settlement: 999999999, amount_cesantia: 888888888 });
  assert.equal(settled.status, 201, JSON.stringify(settled.data));
  assert.ok(settled.data.total_settlement < 1000000, `no usa el total enviado: ${settled.data.total_settlement}`);
  assert.equal(get('SELECT status FROM employees WHERE id=?', emp.data.id).status, 'liquidado');
  assert.equal((await request('POST', '/payroll/settlements', a.token, { employee_id: emp.data.id, reason: 'inventado' })).status, 400);

  // Aprobación atómica y asiento visible; reconstruir el libro conserva el asiento de nómina.
  const worker = await request('POST', '/payroll/employees', a.token, employeeBody({ identification: 'PA888888', salary_monthly: 60000 }));
  const p2 = await request('POST', '/payroll/periods', a.token, { name: 'Quincena 2', start_date: '2026-02-01', end_date: '2026-02-15' });
  assert.equal((await request('POST', `/payroll/periods/${p2.data.id}/generate`, a.token, {})).status, 200);
  const approved = await request('POST', `/payroll/periods/${p2.data.id}/approve`, a.token, {});
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.ok(approved.data.journal_entry_id, 'aprobada con asiento');
  assert.equal(get("SELECT COUNT(*) n FROM audit_log WHERE company_id=? AND entity='payroll_period' AND action='approve'", a.cid).n, 1);
  assert.equal((await request('POST', `/payroll/periods/${p2.data.id}/approve`, a.token, {})).status, 400, 'no se aprueba dos veces');
  rebuildLedger(a.cid);
  assert.equal(get("SELECT COUNT(*) n FROM journal_entries WHERE company_id=? AND ref_type='payroll_period' AND ref_id=?", a.cid, p2.data.id).n, 1, 'rebuildLedger repone la nómina');

  // Con el período contable cerrado no se aprueba ni se revierte, y el estado no queda a medias.
  const p3 = await request('POST', '/payroll/periods', a.token, { name: 'Quincena 3', start_date: '2026-04-01', end_date: '2026-04-15' });
  await request('POST', `/payroll/periods/${p3.data.id}/generate`, a.token, {});
  insert('closing_periods', { company_id: a.cid, year: 2026, month: 4, status: 'closed' });
  const blocked = await request('POST', `/payroll/periods/${p3.data.id}/approve`, a.token, {});
  assert.equal(blocked.status, 400, JSON.stringify(blocked.data));
  assert.equal(get('SELECT status FROM payroll_periods WHERE id=?', p3.data.id).status, 'draft', 'no queda aprobada sin asiento');
  insert('closing_periods', { company_id: a.cid, year: 2026, month: 2, status: 'closed' });
  const locked = await request('POST', `/payroll/periods/${p2.data.id}/unapprove`, a.token, {});
  assert.equal(locked.status, 400, JSON.stringify(locked.data));
  assert.equal(get('SELECT status FROM payroll_periods WHERE id=?', p2.data.id).status, 'approved', 'el rechazo no cambia el estado');
  assert.equal(get("SELECT COUNT(*) n FROM journal_entries WHERE company_id=? AND ref_type='payroll_period' AND ref_id=?", a.cid, p2.data.id).n, 1);
  void worker; void all; void run;
});
