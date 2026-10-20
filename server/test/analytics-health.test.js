import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'analytics-health-'));
process.env.DB_PATH = path.join(dir, 'db.sqlite');
process.env.PLATFORM_ADMIN_EMAILS = 'health-root@test.invalid';
const { app } = await import('../src/index.js');
const { insert, get, all } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');

function request(url, token) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    Object.assign(req, { method: 'GET', url: `/api${url}`, headers: token ? { authorization: `Bearer ${token}` } : {},
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, setHeader() {}, getHeader() {}, removeHeader() {},
      writeHead(status) { this.statusCode = status; },
      write() {}, end(body) { resolve({ status: this.statusCode, body: JSON.parse(String(body || '{}')) }); } });
    app.handle(req, res, reject);
  });
}

test('ficha de salud explica estados, protege acceso, conserva hitos y audita la consulta', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const states = [
    ['Nueva', 'registered', 'new'], ['Activa', 'activated', 'active'],
    ['Riesgo', 'activated', 'at_risk'], ['Inactiva', 'activated', 'inactive'],
    ['Reactivada', 'activated', 'active'],
  ];
  const companies = states.map(([name]) => insert('companies', { name, created_at: '2026-01-01T12:00:00Z' }));
  for (let index = 0; index < companies.length; index += 1) {
    const [, stage, state] = states[index];
    const companyId = companies[index];
    insert('company_health', { company_id: companyId, lifecycle_stage: stage, activity_state: state,
      registered_at: '2026-01-01', configured_at: '2026-01-02', activated_at: '2026-01-03', median_gap_days: 8,
      reasons: JSON.stringify([{ code: 'days_since_activity', text: `Razón ${state}`,
        data: { days: 15, effective_threshold_days: 20 } }]) });
    if (index === 2) {
      insert('company_activity_daily', { company_id: companyId, day: '2026-10-20',
        ops_count: 1, significant_ops: 1, modules_mask: 1 });
    }
    if (index === 4) insert('activity_events', { company_id: companyId,
      event_type: 'reactivated', occurred_at: '2026-10-01T10:00:00Z' });
  }
  const adminCompany = insert('companies', { name: 'Plataforma', created_at: '2020-01-01' });
  const user = insert('users', {
    company_id: adminCompany, name: 'Admin', email: 'health-root@test.invalid',
    password_hash: 'x', role: 'admin',
  });
  const token = 'health-token';
  insert('sessions', {
    token: hashToken(token), token_hash: hashToken(token), user_id: user,
    mfa_verified_at: new Date().toISOString(),
  });
  const company = companies[2];
  for (const companyId of companies) {
    const result = await request(`/platform/analytics/companies/${companyId}/health`, token);
    assert.equal(result.status, 200);
    assert.equal(result.body.activity_state, states[companies.indexOf(companyId)][2]);
    assert.ok(result.body.identity.name);
  }
  const result = await request(`/platform/analytics/companies/${company}/health`, token);
  const risk = await request('/platform/analytics/at-risk?limit=100&offset=0', token);
  const riskRow = risk.body.rows.find((row) => row.id === company);
  assert.equal(riskRow.activity_state, result.body.activity_state);
  assert.equal(riskRow.reason, result.body.reasons[0].text);
  assert.equal(result.body.median_gap_days, 8);
  assert.equal(result.body.threshold_days, 20);
  assert.equal(result.body.modules[0].rate, 3);
  assert.ok(result.body.activity.length === 90);
  assert.ok(result.body.milestones.some((event) => event.type === 'registered'));
  assert.ok(result.body.milestones.some((event) => event.type === 'configured'));
  assert.ok(result.body.milestones.some((event) => event.type === 'activated'));
  for (let index = 0; index < 25; index += 1) insert('activity_events', {
    company_id: company, event_type: 'first_sale',
    occurred_at: `2026-09-${String(index % 28 + 1).padStart(2, '0')}T10:00:00Z`,
  });
  const withManyEvents = await request(`/platform/analytics/companies/${company}/health`, token);
  assert.ok(withManyEvents.body.milestones.some((event) => event.type === 'registered'));
  assert.ok(withManyEvents.body.milestones.some((event) => event.type === 'configured'));
  assert.equal(withManyEvents.body.state_history.length, 0);
  assert.equal(withManyEvents.body.milestones.filter((event) => event.type === 'first_sale').length, 1);
  for (let index = 0; index < 23; index += 1) insert('activity_events', {
    company_id: company,
    event_type: 'state_changed',
    occurred_at: `2026-10-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
  });
  const stateHistory = await request(`/platform/analytics/companies/${company}/health`, token);
  assert.equal(stateHistory.body.state_history.length, 20);
  assert.equal(JSON.stringify(result.body).includes('@'), false);
  assert.equal(JSON.stringify(result.body).includes('amount'), false);
  assert.equal((await request('/platform/analytics/companies/999999/health', token)).status, 404);
  assert.equal((await request('/platform/analytics/companies/no/health', token)).status, 400);
  assert.equal((await request(`/platform/analytics/companies/${company}/health`)).status, 401);
  const normalCompany = insert('companies', { name: 'No superadmin', created_at: '2026-01-01' });
  const normalUser = insert('users', {
    company_id: normalCompany, name: 'Usuario', email: 'normal@test.invalid',
    password_hash: 'x', role: 'admin',
  });
  const normalToken = 'normal-token';
  insert('sessions', { token: hashToken(normalToken), token_hash: hashToken(normalToken), user_id: normalUser });
  assert.equal((await request(`/platform/analytics/companies/${company}/health`, normalToken)).status, 403);
  const noMfaToken = 'no-mfa-token';
  insert('sessions', { token: hashToken(noMfaToken), token_hash: hashToken(noMfaToken), user_id: user });
  assert.equal((await request(`/platform/analytics/companies/${company}/health`, noMfaToken)).status, 403);
  assert.equal((await request(`/platform/analytics/companies/${adminCompany}/health`, token)).status, 404);
  const auditRows = all(`SELECT id FROM platform_audit
    WHERE action='platform.analytics.company_health.view' AND target_company_id=?`, company);
  assert.ok(auditRows.length > 0);
});
