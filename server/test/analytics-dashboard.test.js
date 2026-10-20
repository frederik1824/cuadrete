import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const directory = mkdtempSync(path.join(tmpdir(), 'analytics-dashboard-'));
process.env.DB_PATH = path.join(directory, 'test.db');
process.env.PLATFORM_ADMIN_EMAILS = 'root@dashboard.test';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const metrics = await import('../src/analytics/metrics.js');

function request(method, url, token) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      setHeader() {},
      getHeader() {},
      removeHeader() {},
      writeHead(status) { this.statusCode = status; },
      write() {},
      end(body) { resolve({ status: this.statusCode, data: JSON.parse(String(body || '{}')) }); },
    });
    app.handle(req, res, reject);
  });
}

function createCompany(name, createdAt, mode = 'simple') {
  const id = insert('companies', { name, trade_name: name, created_at: `${createdAt}T12:00:00Z`, ui_mode: mode });
  return id;
}

function createAdmin() {
  const companyId = createCompany('Plataforma', '2020-01-01');
  const userId = insert('users', {
    company_id: companyId,
    name: 'Root privado',
    email: 'root@dashboard.test',
    password_hash: 'unused',
    role: 'admin',
  });
  const token = 'dashboard-admin-token';
  insert('sessions', {
    token: hashToken(token), token_hash: hashToken(token), user_id: userId,
    mfa_verified_at: new Date().toISOString(),
  });
  return token;
}

function setHealth(companyId, fields = {}) {
  insert('company_health', {
    company_id: companyId,
    lifecycle_stage: 'registered',
    activity_state: 'active',
    registered_at: '2026-01-01T12:00:00Z',
    reasons: '[]',
    ...fields,
  });
}

function setActivity(companyId, day, significantOps, modulesMask = 0) {
  insert('company_activity_daily', {
    company_id: companyId, day, ops_count: significantOps,
    significant_ops: significantOps, modules_mask: modulesMask,
  });
}

test('métricas calculan el resumen, embudo, serie, cohorte y módulos con cifras conocidas', (t) => {
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const freePlan = get("SELECT id FROM plans WHERE code='free'").id;
  const paidPlan = get("SELECT id FROM plans WHERE code='basic'").id;
  const first = createCompany('Empresa Uno', '2026-01-01');
  const second = createCompany('Empresa Dos', '2026-01-02', 'advanced');
  const third = createCompany('Empresa Tres', '2025-12-01');
  for (const [companyId, planId] of [[first, freePlan], [third, freePlan], [second, paidPlan]]) {
    run(`INSERT OR IGNORE INTO subscriptions(company_id,plan_id,status,cycle_anchor_day,cycle_anchor_date)
      VALUES(?,?, 'active', 1, '2026-01-01')`, companyId, planId);
    run('UPDATE subscriptions SET plan_id=? WHERE company_id=?', planId, companyId);
  }
  setHealth(first, {
    lifecycle_stage: 'activated', configured_at: '2026-01-02',
    activated_at: '2026-01-03', first_significant_at: '2026-01-03',
  });
  setHealth(second, {
    lifecycle_stage: 'recurring', configured_at: '2026-01-03',
    activated_at: '2026-01-04', first_significant_at: '2026-01-04',
  });
  setHealth(third, { lifecycle_stage: 'activated', first_significant_at: '2025-12-05' });
  setActivity(first, '2026-01-03', 2, 1);
  setActivity(first, '2026-01-04', 1, 2);
  setActivity(first, '2026-01-08', 1, 1);
  setActivity(second, '2026-01-04', 3, 16);
  setActivity(third, '2025-12-05', 1, 4);
  setActivity(third, '2025-12-31', 1, 4);
  insert('activity_events', {
    company_id: first, event_type: 'plan_changed', occurred_at: '2026-01-04T16:00:00Z',
    meta: JSON.stringify({ from_plan_code: 'free', to_plan_code: 'basic' }),
  });
  insert('activity_events', {
    company_id: second, event_type: 'reactivated', occurred_at: '2026-01-04T16:00:00Z',
  });
  assert.equal(get(`SELECT p.code FROM subscriptions s JOIN plans p ON p.id=s.plan_id
    WHERE s.company_id=?`, second).code, 'basic');
  const params = { from: '2026-01-01', to: '2026-01-05', plan: '', mode: '' };

  const overview = metrics.getOverview(params);
  // Dos empresas registradas en rango activaron; ambas operaron y hay una reactivación.
  assert.equal(overview.total_companies, 3);
  assert.equal(overview.new_companies, 2);
  assert.equal(overview.active_7d, 3);
  assert.equal(overview.registration_activation.activated, 2);
  assert.equal(overview.registration_activation.rate, 100);
  assert.equal(overview.reactivated, 1);
  assert.equal(overview.free_to_paid.conversions, 1);
  assert.equal(overview.users_active, null);
  assert.equal(overview.plans.find((plan) => plan.code === 'free').plan_name,
    overview.plans.find((plan) => plan.code === 'free').name);

  const retention = metrics.getOverview({ ...params, to: '2026-02-01' }).retention;
  // Solo cuentan cohortes registradas en el rango; para 30 días no hay cohorte elegible.
  assert.deepEqual(retention.day7, { count: 1, eligible: 2, rate: 50 });
  assert.deepEqual(retention.day30, { count: 0, eligible: 0, rate: null });

  const funnel = metrics.getFunnel(params);
  assert.deepEqual(funnel.stages.map((stage) => stage.count), [2, 2, 2, 1, 1]);
  assert.equal(funnel.stages[2].step_rate, 100);
  assert.equal(funnel.stages[4].overall_rate, 50);
  assert.equal(metrics.getFunnel({ ...params, plan: 'free' }).stages[0].count, 1);
  assert.equal(metrics.getFunnel({ ...params, mode: 'advanced' }).stages[0].count, 1);

  const series = metrics.getTimeseries({ ...params, granularity: 'day' });
  assert.deepEqual(series.map((row) => row.period), ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05']);
  assert.deepEqual(series.map((row) => row.operations), [0, 0, 2, 4, 0]);
  assert.deepEqual(series.map((row) => row.registrations), [1, 1, 0, 0, 0]);

  const cohorts = metrics.getCohorts({ ...params, months: 2 });
  assert.equal(cohorts.find((row) => row.cohort === '2026-01').size, 2);
  assert.equal(cohorts.find((row) => row.cohort === '2026-01').months[0].rate, 100);
  const modules = metrics.getModuleUsage({ ...params, from: '2026-01-01', to: '2026-01-05' });
  assert.equal(modules.find((row) => row.module === 'Ventas').companies, 1);
  assert.equal(modules.find((row) => row.module === 'Punto de venta').companies, 1);
  run(`UPDATE company_health SET activity_state='at_risk',last_significant_at='2025-12-05',
    reasons=?,trend='down' WHERE company_id=?`,
  '[{"code":"inactivity","text":"Sin operaciones desde hace 40 días"}]', third);
  const fourth = createCompany('Empresa Cuatro', '2026-01-03', 'advanced');
  const recentActivityDay = new Date(Date.now() - 8 * 86400000).toISOString().slice(0, 10);
  run(`INSERT OR IGNORE INTO subscriptions(company_id,plan_id,status,cycle_anchor_day,cycle_anchor_date)
    VALUES(?,?, 'active', 1, '2026-01-01')`, fourth, paidPlan);
  setHealth(fourth, {
    lifecycle_stage: 'configured', activity_state: 'follow_up',
    last_significant_at: recentActivityDay, trend: 'up',
  });
  const riskPage = metrics.getAtRisk({ ...params, state: '', limit: 1, offset: 0 });
  assert.equal(riskPage.total, 2);
  assert.equal(riskPage.rows.length, 1);
  assert.equal(riskPage.rows[0].reason, 'Sin operaciones desde hace 40 días');
  assert.equal(metrics.getAtRisk({ ...params, min_days: 30, limit: 25, offset: 0 }).total, 1);
  assert.equal(metrics.getAtRisk({ ...params, trend: 'down', limit: 25, offset: 0 }).total, 1);
  assert.equal(metrics.getAtRisk({ ...params, plan: 'free', limit: 25, offset: 0 }).total, 1);
  assert.equal(metrics.getAtRisk({ ...params, mode: 'simple', limit: 25, offset: 0 }).total, 1);
  assert.equal(metrics.getAtRisk({ ...params, stage: 'activated', limit: 25, offset: 0 }).total, 1);
  const filteredPage = metrics.getAtRisk({ ...params, trend: 'down', limit: 1, offset: 1 });
  assert.equal(filteredPage.total, 1);
  assert.equal(filteredPage.rows.length, 0);
  assert.ok(get("SELECT id FROM subscriptions WHERE company_id=? AND plan_id=?", first, freePlan));
});

test('filtros comunes y base vacía producen valores válidos', (t) => {
  const params = { from: '1999-01-01', to: '1999-01-02', plan: '', mode: '' };
  const empty = metrics.getOverview(params);
  assert.equal(empty.new_companies, 0);
  assert.equal(empty.registration_activation.rate, 0);
  assert.equal(empty.data_sufficiency.enough_history_days, false);
  const free = metrics.getOverview({ ...params, plan: 'free' });
  assert.equal(free.new_companies, 0);
  const emptyPlan = metrics.getOverview({ ...params, plan: 'custom' });
  assert.equal(emptyPlan.total_companies, 0);
  assert.deepEqual(emptyPlan.data_sufficiency, { enough_companies: false, enough_history_days: false });
  const advanced = metrics.getFunnel({ ...params, mode: 'advanced' });
  assert.equal(advanced.stages[0].count, 0);
});

test('rutas validan parámetros, protegen acceso y conservan respuestas privadas', async (t) => {
  const token = createAdmin();
  const internalCompany = get("SELECT company_id FROM users WHERE email='root@dashboard.test'").company_id;
  const publicCompanyCount = get('SELECT COUNT(*) count FROM companies WHERE id<>?', internalCompany).count;
  assert.equal(metrics.getOverview({
    from: '1999-01-01', to: '2027-01-01', plan: '', mode: '',
  }).total_companies, publicCompanyCount);
  const invalidRange = await request('GET', '/platform/analytics/overview?from=2025-01-01&to=2026-02-06', token);
  assert.equal(invalidRange.status, 400);
  const invalidDate = await request('GET', '/platform/analytics/overview?from=2026-02-30&to=2026-03-01', token);
  assert.equal(invalidDate.status, 400);
  const invalidPlan = await request('GET', '/platform/analytics/overview?plan=bogus', token);
  assert.equal(invalidPlan.status, 400);
  const invalidMode = await request('GET', '/platform/analytics/overview?mode=full', token);
  assert.equal(invalidMode.status, 400);
  const invalidGranularity = await request('GET', '/platform/analytics/timeseries?granularity=quarter', token);
  assert.equal(invalidGranularity.status, 400);
  assert.equal((await request('GET', '/platform/analytics/cohorts?months=13', token)).status, 400);
  assert.equal((await request('GET', '/platform/analytics/overview')).status, 401);
  assert.equal((await request('GET', '/platform/analytics/at-risk?limit=101', token)).status, 400);
  assert.equal((await request('GET', '/platform/analytics/at-risk?state=active', token)).status, 400);
  assert.equal((await request('GET', '/platform/analytics/at-risk?min_days=-1', token)).status, 400);
  assert.equal((await request('GET', '/platform/analytics/at-risk?trend=sideways', token)).status, 400);
  assert.equal((await request('GET', '/platform/analytics/at-risk?stage=unknown', token)).status, 400);

  const response = await request('GET', '/platform/analytics/overview?from=1999-01-01&to=1999-01-02', token);
  const serialized = JSON.stringify(response.data).toLowerCase();
  assert.equal(serialized.includes('root@dashboard.test'), false);
  assert.equal(serialized.includes('root privado'), false);
  assert.equal(serialized.includes('rnc'), false);

  const metricResponses = await Promise.all([
    request('GET', '/platform/analytics/funnel?from=1999-01-01&to=1999-01-02', token),
    request('GET', '/platform/analytics/timeseries?from=1999-01-01&to=1999-01-02', token),
    request('GET', '/platform/analytics/cohorts?months=1&from=1999-01-01&to=1999-01-02', token),
    request('GET', '/platform/analytics/modules?from=1999-01-01&to=1999-01-02', token),
    request('GET', '/platform/analytics/at-risk?from=1999-01-01&to=1999-01-02', token),
    request('GET', '/platform/analytics/status', token),
  ]);
  for (const metricResponse of metricResponses) {
    const body = JSON.stringify(metricResponse.data).toLowerCase();
    assert.equal(body.includes('root@dashboard.test'), false);
    assert.equal(body.includes('root privado'), false);
    assert.equal(/"(?:email|rnc|amount|total_amount|document_content)"\s*:/.test(body), false);
  }

  const riskCompany = get("SELECT company_id FROM company_health WHERE activity_state='at_risk' LIMIT 1");
  if (riskCompany) {
    const riskUrl = '/platform/analytics/at-risk?state=at_risk&limit=100';
    assert.equal((await request('GET', riskUrl, token)).data.total, 1);
    run("UPDATE company_health SET activity_state='inactive' WHERE company_id=?", riskCompany.company_id);
    assert.equal((await request('GET', riskUrl, token)).data.total, 1, 'la segunda lectura usa caché');
    assert.equal((await request('POST', `/platform/analytics/evaluate?company_id=${riskCompany.company_id}`, token)).status, 200);
    assert.equal((await request('GET', riskUrl, token)).data.total, 0, 'evaluate invalida la caché');
  }
});
