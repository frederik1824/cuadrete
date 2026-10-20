import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'analytics-resources-'));
process.env.DB_PATH = path.join(dir, 'db.sqlite');
process.env.PLATFORM_ADMIN_EMAILS = 'resources-root@test.invalid';
const { app } = await import('../src/index.js');
const { insert, get, all, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { collectResourceUsage } = await import('../src/analytics/resources.js');

function request(method, url, token, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    const headers = {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
    };
    Object.assign(req, { method, url: `/api${url}`, headers, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {},
      setHeader(name, value) { this.headers[name] = value; }, getHeader(name) { return this.headers[name]; },
      removeHeader(name) { delete this.headers[name]; }, writeHead(status) { this.statusCode = status; }, write() {},
      end(chunk) {
        let data;
        try { data = JSON.parse(String(chunk)); } catch { data = String(chunk); }
        resolve({ status: this.statusCode, data });
      },
    });
    app.handle(req, res, (error) => resolve({ status: error?.status || 500, data: { error: error?.message } }));
  });
}

function session(userId, mfa = true) {
  const token = `tok-${userId}-${Math.random().toString(36).slice(2)}`;
  insert('sessions', {
    token: hashToken(token), token_hash: hashToken(token), user_id: userId,
    mfa_verified_at: mfa ? new Date().toISOString() : null,
  });
  return token;
}

test('recursos: mide por empresa, excluye la interna, no mezcla empresas y protege el acceso', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const platform = insert('companies', { name: 'Plataforma' });
  const adminUser = insert('users', {
    company_id: platform, name: 'Root', email: 'resources-root@test.invalid', password_hash: 'x', role: 'admin',
  });
  const root = session(adminUser);
  const big = insert('companies', { name: 'Grande SRL' });
  const small = insert('companies', { name: 'Pequeña SRL' });
  const bigClient = insert('contacts', { company_id: big, name: 'Cliente grande' });
  for (let index = 0; index < 5; index += 1) insert('contacts', { company_id: big, name: `Extra ${index}` });
  insert('contacts', { company_id: small, name: 'Cliente pequeño' });
  insert('sales_docs', { company_id: big, doc_type: 'invoice', status: 'open', contact_id: bigClient, date: '2026-10-20' });
  insert('item_images', { company_id: big, item_id: insert('items', { company_id: big, name: 'Prod', price: 1 }),
    data: 'x'.repeat(1000) });
  insert('company_health', { company_id: big, activity_state: 'inactive' });

  // Acceso
  assert.equal((await request('GET', '/platform/analytics/resources/summary')).status, 401);
  const plain = insert('users', { company_id: big, name: 'Dueño', email: 'dueno@big.test', password_hash: 'x', role: 'admin' });
  assert.equal((await request('GET', '/platform/analytics/resources/summary', session(plain))).status, 403);
  assert.equal((await request('GET', '/platform/analytics/resources/summary', session(adminUser, false))).status, 403);

  // Sin mediciones todavía
  const empty = (await request('GET', '/platform/analytics/resources/summary', root)).data;
  assert.equal(empty.totals, null);

  // Medición (idempotente) y exclusión de la empresa interna
  const first = (await request('POST', '/platform/analytics/resources/collect', root, {})).data;
  assert.equal(first.ok, true);
  await request('POST', '/platform/analytics/resources/collect', root, {});
  const stored = all('SELECT company_id FROM resource_usage_daily');
  assert.equal(stored.length, 2, 'una fila por empresa y día, sin duplicar');
  assert.equal(stored.some((row) => row.company_id === platform), false, 'la empresa interna no se mide');
  assert.ok(get("SELECT 1 FROM platform_audit WHERE action='platform.analytics.resources_collected'"));

  const bigRow = get('SELECT * FROM resource_usage_daily WHERE company_id=?', big);
  const smallRow = get('SELECT * FROM resource_usage_daily WHERE company_id=?', small);
  assert.ok(bigRow.rows_total > smallRow.rows_total, 'cuenta filas propias de cada empresa');
  assert.equal(bigRow.docs_total, 1);
  assert.ok(bigRow.attachments_bytes >= 1000, 'cuenta los bytes de imágenes');
  assert.equal(smallRow.attachments_bytes, 0);
  assert.ok(bigRow.db_bytes_estimated > smallRow.db_bytes_estimated);

  // Resumen, ranking y serie
  const summary = (await request('GET', '/platform/analytics/resources/summary', root)).data;
  assert.equal(summary.totals.companies, 2);
  assert.ok(summary.database.file_bytes > 0);
  assert.match(summary.estimate_note, /estimaciones/);
  assert.equal(summary.by_state.find((item) => item.state === 'inactive').companies, 1);
  const top = (await request('GET', '/platform/analytics/resources/top?by=rows', root)).data.companies;
  assert.equal(top[0].company_id, big);
  assert.equal(top[0].state, 'inactive');
  const onlyInactive = (await request('GET', '/platform/analytics/resources/top?state=inactive', root)).data.companies;
  assert.deepEqual(onlyInactive.map((item) => item.company_id), [big]);
  assert.equal((await request('GET', '/platform/analytics/resources/top?state=raro', root)).status, 400);
  assert.equal((await request('GET', '/platform/analytics/resources/top?by=raro', root)).status, 400);
  assert.equal((await request('GET', '/platform/analytics/resources/timeseries', root)).data.series.length, 1);
  assert.equal(JSON.stringify(top).includes('@'), false, 'sin correos en el monitoreo');

  // Las mediciones desaparecen con la empresa
  const lonely = insert('companies', { name: 'Sola SRL' });
  collectResourceUsage();
  assert.ok(get('SELECT 1 FROM resource_usage_daily WHERE company_id=?', lonely));
  run('DELETE FROM companies WHERE id=?', lonely);
  assert.equal(get('SELECT 1 FROM resource_usage_daily WHERE company_id=?', lonely), undefined);
});

test('configuración: valida, audita y no permite activar envío ni suspensión automáticos', async () => {
  const user = all("SELECT id FROM users WHERE email='resources-root@test.invalid'")[0].id;
  const root = session(user);
  const read = async () => (await request('GET', '/platform/analytics/settings', root)).data;
  const put = (body) => request('PUT', '/platform/analytics/settings', root, body);

  const initial = await read();
  assert.equal(initial.auto_send_enabled, false);
  assert.equal(initial.suspension_review_enabled, false);
  assert.deepEqual(initial.thresholds, { follow_up: 7, at_risk: 15, inactive: 30, prolonged_inactive: 60 });
  assert.equal(initial.max_contacts_per_90_days, 2);

  // Validaciones
  assert.equal((await put({ thresholds: { follow_up: 20, at_risk: 15, inactive: 30, prolonged_inactive: 60 } })).status, 400);
  assert.equal((await put({ cadence_factor: 99 })).status, 400);
  assert.equal((await put({ max_contacts_per_90_days: 0 })).status, 400);
  assert.equal((await put({ max_contacts_per_90_days: 2.5 })).status, 400);
  assert.equal((await put({ storage_policy: 'x'.repeat(501) })).status, 400);
  assert.equal((await put({ auto_send_enabled: true })).status, 400, 'el envío automático no se puede activar');
  assert.equal((await put({ suspension_review_enabled: true })).status, 400, 'la suspensión automática no se puede activar');
  assert.equal((await put(null)).status, 400);
  assert.deepEqual((await read()).thresholds, initial.thresholds, 'una petición inválida no cambia nada');

  // Cambio válido, auditado y con recomendación de reevaluar
  const changed = await put({
    thresholds: { follow_up: 10, at_risk: 20, inactive: 40, prolonged_inactive: 90 },
    max_contacts_per_90_days: 3,
    storage_policy: '<b>Revisar</b> cuentas con inactividad prolongada cada trimestre.',
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.reevaluate_recommended, true);
  assert.equal(changed.data.settings.thresholds.at_risk, 20);
  assert.equal(changed.data.settings.max_contacts_per_90_days, 3);
  assert.equal(changed.data.settings.storage_policy, 'Revisar cuentas con inactividad prolongada cada trimestre.');
  assert.equal(changed.data.settings.auto_send_enabled, false);
  const audits = all("SELECT detail FROM platform_audit WHERE action='analytics.settings_changed'").map((row) => JSON.parse(row.detail));
  assert.ok(audits.some((detail) => detail.keys.includes('thresholds')));
  assert.ok(audits.some((detail) => detail.keys.includes('max_contacts_per_90_days')));
  assert.equal((await put({ max_contacts_per_90_days: 3 })).data.reevaluate_recommended, false);

  // El límite de contactos configurado lo usa el seguimiento
  const { contactSummary } = await import('../src/analytics/retention.js');
  assert.equal(contactSummary(insert('companies', { name: 'Otra' })).max_contacts_90d, 3);

  // Solo superadmin con 2FA
  const stranger = insert('users', { company_id: insert('companies', { name: 'Ajena' }), name: 'X',
    email: 'x@ajena.test', password_hash: 'x', role: 'admin' });
  assert.equal((await request('PUT', '/platform/analytics/settings', session(stranger), { cadence_factor: 3 })).status, 403);
  assert.equal(collectResourceUsage().day.length, 10);
});
