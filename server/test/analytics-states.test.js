import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const directory = mkdtempSync(path.join(tmpdir(), 'analytics-states-'));
process.env.DB_PATH = path.join(directory, 'test.db');
process.env.PLATFORM_ADMIN_EMAILS = 'root@states.test';

const { all, get, insert, run } = await import('../src/db.js');
const { evaluateCompany, runEvaluation } = await import('../src/analytics/evaluate.js');
const { ensureCompanySubscription } = await import('../src/subscription.js');
const {
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  SettingsValidationError,
} = await import('../src/analytics/settings.js');

const now = new Date('2026-01-01T12:00:00.000Z');
const settings = structuredClone(DEFAULT_SETTINGS);
let companyNumber = 0;

test.after(() => rmSync(directory, { recursive: true, force: true }));

function createCompany(name, createdAt = '2025-01-01T00:00:00.000Z') {
  companyNumber += 1;
  return insert('companies', {
    name: `${name}-${companyNumber}`,
    rnc: '123456789',
    email: `company-${companyNumber}@states.test`,
    created_at: createdAt,
  });
}

function addActivity(companyId, offsets, { at = now, operations = 1 } = {}) {
  for (const offset of offsets) {
    const date = new Date(at.getTime() - offset * 24 * 60 * 60 * 1000);
    const day = date.toISOString().slice(0, 10);
    run(`INSERT INTO company_activity_daily(
        company_id, day, ops_count, significant_ops, modules_mask
      ) VALUES(?, ?, ?, ?, 1)
      ON CONFLICT(company_id, day) DO UPDATE SET
        ops_count=excluded.ops_count, significant_ops=excluded.significant_ops`,
    companyId, day, operations, operations);
  }
}

function health(companyId) {
  return get('SELECT * FROM company_health WHERE company_id=?', companyId);
}

function reasons(companyId) {
  return JSON.parse(health(companyId).reasons);
}

function addOwnProduct(companyId, createdAt = '2025-12-20T00:00:00.000Z') {
  insert('items', { company_id: companyId, name: 'Producto de prueba', created_at: createdAt });
}

test('empresa nueva queda en estado new', () => {
  const companyId = createCompany('nueva', '2025-12-30T00:00:00.000Z');
  const result = evaluateCompany(companyId, { now, settings });
  assert.equal(result.activity_state, 'new');
  assert.equal(health(companyId).lifecycle_stage, 'registered');
});

test('empresa configurada sin operaciones explica el tiempo desde su configuración', () => {
  const companyId = createCompany('configurada-sin-operaciones', '2025-12-01T00:00:00.000Z');
  addOwnProduct(companyId, '2025-12-28T12:00:00.000Z');
  const result = evaluateCompany(companyId, { now, settings });
  assert.equal(result.activity_state, 'new');
  assert.equal(health(companyId).lifecycle_stage, 'configured');
  assert.match(reasons(companyId)[0].text, /Aún no ha registrado una operación; lleva 4 días desde que completó su configuración/);
});

test('primera operación activa el ciclo de vida', () => {
  const companyId = createCompany('activada');
  addActivity(companyId, [0]);
  evaluateCompany(companyId, { now, settings });
  assert.equal(health(companyId).lifecycle_stage, 'activated');
  assert.equal(health(companyId).first_significant_at, '2026-01-01');
  assert.equal(health(companyId).last_significant_at, '2026-01-01');
});

test('cuatro días de actividad en 30 días hacen recurrente a la empresa', () => {
  const companyId = createCompany('recurrente');
  addActivity(companyId, [0, 5, 10, 15]);
  evaluateCompany(companyId, { now, settings });
  assert.equal(health(companyId).lifecycle_stage, 'recurring');
  assert.equal(health(companyId).active_days_30, 4);
});

test('cadencia semanal: 16 días sigue activa y 19 días queda en riesgo', () => {
  const activeCompany = createCompany('semanal-activa');
  addActivity(activeCompany, [16, 23, 30, 37, 44]);
  assert.equal(evaluateCompany(activeCompany, { now, settings }).activity_state, 'active');

  const riskCompany = createCompany('semanal-en-riesgo');
  addActivity(riskCompany, [19, 26, 33, 40, 47]);
  assert.equal(evaluateCompany(riskCompany, { now, settings }).activity_state, 'at_risk');
});

test('cadencia mensual de 365 días mantiene activa una empresa a los 35 días', () => {
  const companyId = createCompany('mensual-35');
  addActivity(companyId, [35, 65, 95]);
  const result = evaluateCompany(companyId, { now, settings });
  assert.equal(result.activity_state, 'active');
  assert.equal(health(companyId).median_gap_days, 30);
});

test('cadencia mensual usa tres apariciones de hasta 365 días a los 80 días', () => {
  const companyId = createCompany('mensual-80');
  addActivity(companyId, [80, 110, 140]);
  const result = evaluateCompany(companyId, { now, settings });
  assert.equal(health(companyId).median_gap_days, 30);
  assert.ok(['inactive', 'prolonged_inactive'].includes(result.activity_state));
});

test('menos de tres días activos usa umbrales fijos y lo explica', () => {
  const companyId = createCompany('pocos-dias');
  addActivity(companyId, [31, 32]);
  const result = evaluateCompany(companyId, { now, settings });
  assert.equal(result.activity_state, 'inactive');
  assert.equal(health(companyId).median_gap_days, null);
  assert.equal(reasons(companyId)[0].code, 'days_since_activity');
  assert.match(reasons(companyId)[1].text, /menos de 3 días activos/);
});

test('cadencia diaria clasifica 8, 16, 31 y 61 días', () => {
  const cases = [
    [8, 'follow_up'],
    [16, 'at_risk'],
    [31, 'inactive'],
    [61, 'prolonged_inactive'],
  ];
  for (const [age, expected] of cases) {
    const companyId = createCompany(`diaria-${age}`);
    addActivity(companyId, Array.from({ length: 12 }, (_, index) => age + index));
    assert.equal(evaluateCompany(companyId, { now, settings }).activity_state, expected);
  }
});

test('caída de actividad ordena primero la razón decisiva y matiza la cadencia', () => {
  const companyId = createCompany('caida-recurrente');
  const earlierNow = new Date('2025-12-01T12:00:00.000Z');
  addActivity(companyId, [0, 7, 14, 21], { at: earlierNow });
  evaluateCompany(companyId, { now: earlierNow, settings });
  assert.equal(health(companyId).lifecycle_stage, 'recurring');

  run('DELETE FROM company_activity_daily WHERE company_id=?', companyId);
  addActivity(companyId, [16, 23, 30, 37, 44, 51]);
  const result = evaluateCompany(companyId, { now, settings });
  const companyReasons = reasons(companyId);

  assert.equal(result.activity_state, 'at_risk');
  assert.equal(companyReasons[0].code, 'activity_decline');
  assert.equal(companyReasons[0].text, 'Los días activos bajaron de 4 a 2 frente a los 30 días anteriores.');
  assert.equal(companyReasons[1].code, 'days_since_activity');
  assert.match(companyReasons[1].text, /Última operación hace 16 días; su cadencia habitual es cada 7 días/);
  assert.doesNotMatch(companyReasons[1].text, /dentro de su cadencia/);
});

test('las razones pluralizan una cadencia de un día correctamente', () => {
  const companyId = createCompany('cadencia-un-dia');
  addActivity(companyId, [1, 2, 3]);
  evaluateCompany(companyId, { now, settings });
  const activityReason = reasons(companyId).find((reason) => reason.code === 'days_since_activity');
  assert.match(activityReason.text, /hace 1 día \(dentro de su cadencia habitual de 1 día\)/);
  assert.doesNotMatch(activityReason.text, /1 días/);
});

test('la reactivación tras inactividad crea un evento histórico una sola vez', () => {
  const companyId = createCompany('reactivada');
  addActivity(companyId, [61, 62, 63, 64]);
  evaluateCompany(companyId, { now, settings });
  assert.equal(health(companyId).activity_state, 'prolonged_inactive');

  addActivity(companyId, [0]);
  evaluateCompany(companyId, { now, settings });
  evaluateCompany(companyId, { now, settings });
  const event = get(`SELECT meta FROM activity_events
    WHERE company_id=? AND event_type='reactivated'`, companyId);
  assert.equal(JSON.parse(event.meta).gap_days, 62);
  assert.equal(get(`SELECT COUNT(*) count FROM activity_events
    WHERE company_id=? AND event_type='reactivated'`, companyId).count, 1);
});

test('lifecycle_stage no retrocede aunque desaparezcan agregados posteriores', () => {
  const companyId = createCompany('etapa-monotona');
  addActivity(companyId, [0, 2, 4, 6]);
  evaluateCompany(companyId, { now, settings });
  assert.equal(health(companyId).lifecycle_stage, 'recurring');

  run('DELETE FROM company_activity_daily WHERE company_id=?', companyId);
  evaluateCompany(companyId, { now, settings });
  assert.equal(health(companyId).lifecycle_stage, 'recurring');
});

test('razones son legibles y no exponen datos sensibles', () => {
  const companyId = createCompany('razon-privada');
  addActivity(companyId, [0, 1, 2, 3]);
  evaluateCompany(companyId, { now, settings });
  const text = JSON.stringify(reasons(companyId));
  assert.match(text, /Operó hoy/);
  assert.doesNotMatch(text, /123456789|@states\.test|Producto de prueba|\$|RNC/);

  const staleCompany = createCompany('razon-ayer');
  addActivity(staleCompany, [1]);
  evaluateCompany(staleCompany, { now, settings });
  assert.match(JSON.stringify(reasons(staleCompany)), /hace 1 día/);
});

test('cambiar umbrales configurados cambia la clasificación', () => {
  const companyId = createCompany('umbral-personalizado');
  addActivity(companyId, [12, 13, 14]);
  const baselineSettings = {
    ...settings,
    cadence_factor: 1,
    thresholds: { follow_up: 15, at_risk: 20, inactive: 30, prolonged_inactive: 60 },
  };
  const customSettings = {
    ...baselineSettings,
    thresholds: { follow_up: 5, at_risk: 10, inactive: 20, prolonged_inactive: 30 },
  };
  assert.equal(evaluateCompany(companyId, { now, settings: baselineSettings }).activity_state, 'active');
  assert.equal(evaluateCompany(companyId, { now, settings: customSettings }).activity_state, 'at_risk');
});

test('saveSettings rechaza valores inválidos y audita los cambios aceptados', () => {
  assert.throws(() => saveSettings({
    thresholds: { follow_up: 20, at_risk: 10, inactive: 30, prolonged_inactive: 60 },
  }, null), SettingsValidationError);
  assert.throws(() => saveSettings({ cadence_factor: 11 }, null), SettingsValidationError);

  saveSettings({ cadence_factor: 3 }, null);
  const audit = get(`SELECT action, detail FROM platform_audit
    WHERE action='analytics.settings_changed' ORDER BY id DESC LIMIT 1`);
  assert.equal(audit.action, 'analytics.settings_changed');
  assert.deepEqual(JSON.parse(audit.detail).keys, ['cadence_factor']);
  saveSettings({ cadence_factor: DEFAULT_SETTINGS.cadence_factor }, null);
});

test('dos evaluaciones iguales son idempotentes y no duplican eventos', () => {
  const companyId = createCompany('idempotente');
  addActivity(companyId, [0, 1, 2, 3]);
  evaluateCompany(companyId, { now, settings });
  const firstHealth = health(companyId);
  const firstEvents = all('SELECT event_type, dedupe_key FROM activity_events WHERE company_id=?', companyId);

  evaluateCompany(companyId, { now, settings });
  assert.deepEqual(health(companyId), firstHealth);
  assert.deepEqual(all('SELECT event_type, dedupe_key FROM activity_events WHERE company_id=?', companyId), firstEvents);
});

test('la empresa del superadministrador se excluye', () => {
  const companyId = createCompany('plataforma');
  insert('users', {
    company_id: companyId,
    name: 'Superadministrador',
    email: 'root@states.test',
    password_hash: 'unused',
    role: 'admin',
  });
  assert.equal(evaluateCompany(companyId, { now, settings }).skipped, true);
  assert.equal(health(companyId), undefined);
});

test('un presupuesto breve no falla ni corrompe el cursor', () => {
  createCompany('presupuesto-breve');
  const cursorBefore = Number(get(`SELECT value FROM analytics_meta WHERE key='evaluation_cursor'`)?.value || 0);
  const result = runEvaluation({ budgetMs: 1, batchSize: 10, now, settings });
  const cursorAfter = Number(get(`SELECT value FROM analytics_meta WHERE key='evaluation_cursor'`)?.value || 0);

  assert.equal(typeof result.complete, 'boolean');
  assert.ok(Number.isSafeInteger(cursorAfter));
  assert.ok(cursorAfter === 0 || get('SELECT id FROM companies WHERE id=?', cursorAfter));
  assert.ok(cursorAfter >= cursorBefore || result.complete);
});

test('maxCompanies fuerza un parcial determinista y la ejecución reanuda desde el cursor', () => {
  const companies = Array.from({ length: 3 }, (_, index) => createCompany(`lote-reanudable-${index}`));
  run(`INSERT INTO analytics_meta(company_id,key,value) VALUES(NULL,'evaluation_cursor',?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value`, String(companies[0] - 1));

  const partial = runEvaluation({ maxCompanies: 1, batchSize: 100, now, settings });
  assert.equal(partial.complete, false);
  const cursor = Number(get(`SELECT value FROM analytics_meta WHERE key='evaluation_cursor'`).value);
  assert.equal(cursor, companies[0]);

  const resumed = runEvaluation({ batchSize: 500, now, settings });
  assert.equal(resumed.complete, true);
  for (const companyId of companies) {
    assert.ok(get('SELECT company_id FROM company_health WHERE company_id=?', companyId));
  }
  assert.equal(Number(get(`SELECT value FROM analytics_meta WHERE key='evaluation_cursor'`).value), 0);
});

test('evaluar una empresa no lee ni cambia la salud de otra', () => {
  const companyA = createCompany('aislamiento-a');
  const companyB = createCompany('aislamiento-b');
  addActivity(companyA, [0, 1, 2]);
  addActivity(companyB, [31, 32, 33]);
  evaluateCompany(companyB, { now, settings });
  const beforeB = health(companyB);

  evaluateCompany(companyA, { now, settings });
  assert.deepEqual(health(companyB), beforeB);
  assert.equal(health(companyA).company_id, companyA);
});

test('evaluar nunca modifica suscripciones ni elimina datos de negocio', () => {
  const companyId = createCompany('sin-efectos');
  ensureCompanySubscription(companyId, now);
  addOwnProduct(companyId);
  const contactId = insert('contacts', { company_id: companyId, name: 'Cliente de prueba', is_client: 1 });
  insert('sales_docs', {
    company_id: companyId,
    doc_type: 'invoice',
    contact_id: contactId,
    date: '2026-01-01',
    created_at: '2026-01-01T12:00:00.000Z',
  });
  addActivity(companyId, [0, 1, 2]);
  const subscriptionBefore = get('SELECT * FROM subscriptions WHERE company_id=?', companyId);
  const salesBefore = get('SELECT COUNT(*) count FROM sales_docs WHERE company_id=?', companyId).count;
  const itemsBefore = get('SELECT COUNT(*) count FROM items WHERE company_id=?', companyId).count;

  evaluateCompany(companyId, { now, settings });

  assert.deepEqual(get('SELECT * FROM subscriptions WHERE company_id=?', companyId), subscriptionBefore);
  assert.equal(get('SELECT COUNT(*) count FROM sales_docs WHERE company_id=?', companyId).count, salesBefore);
  assert.equal(get('SELECT COUNT(*) count FROM items WHERE company_id=?', companyId).count, itemsBefore);
});
