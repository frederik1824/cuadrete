import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'analytics-retention-'));
process.env.DB_PATH = path.join(dir, 'db.sqlite');
process.env.PLATFORM_ADMIN_EMAILS = 'retention-root@test.invalid';
const { app } = await import('../src/index.js');
const { insert, get, all, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');
const { signOptOutToken } = await import('../src/analytics/retention.js');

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

function session(userId, { mfa = false } = {}) {
  const token = `tok-${userId}-${Math.random().toString(36).slice(2)}`;
  insert('sessions', {
    token: hashToken(token), token_hash: hashToken(token), user_id: userId,
    mfa_verified_at: mfa ? new Date().toISOString() : null,
  });
  return token;
}

function makeCompany(name, { adminEmail = null, verified = true } = {}) {
  const companyId = insert('companies', { name, created_at: '2026-01-01T12:00:00Z' });
  let userId = null;
  if (adminEmail) {
    userId = insert('users', {
      company_id: companyId, name: `Admin ${name}`, email: adminEmail, password_hash: 'x', role: 'admin',
      email_verified_at: verified ? new Date().toISOString() : null,
    });
  }
  return { companyId, userId };
}

const sentMail = [];
setPlatformMailTransportForTests(async (_settings, message) => { sentMail.push(message); return {}; });

test('seguimiento: acceso, plantillas, tareas y contacto manual con baja y límites', async (t) => {
  t.after(() => { setPlatformMailTransportForTests(null); rmSync(dir, { recursive: true, force: true }); });

  const platform = makeCompany('Plataforma', { adminEmail: 'retention-root@test.invalid' });
  const root = session(platform.userId, { mfa: true });
  const rootNoMfa = session(platform.userId);
  const customerA = makeCompany('Cliente A', { adminEmail: 'a@cliente.test' });
  const customerB = makeCompany('Cliente B', { adminEmail: 'b@cliente.test' });
  const noContact = makeCompany('Sin contacto', { adminEmail: 'nocontact@cliente.test', verified: false });
  const customerSession = session(customerA.userId, { mfa: true });
  const base = '/platform/retention';

  // --- Acceso ---
  assert.equal((await request('GET', `${base}/templates`)).status, 401);
  assert.equal((await request('GET', `${base}/templates`, customerSession)).status, 403);
  assert.equal((await request('GET', `${base}/templates`, rootNoMfa)).status, 403);
  assert.equal((await request('POST', `${base}/tasks`, customerSession, { company_id: customerB.companyId, kind: 'contact' })).status, 403);

  // --- Plantillas ---
  const templates = (await request('GET', `${base}/templates`, root)).data;
  assert.deepEqual(templates.templates.map((item) => item.key), ['at_risk', 'follow_up', 'reactivation']);
  assert.ok(templates.variables.includes('empresa'));
  const put = (key, body) => request('PUT', `${base}/templates/${key}`, root, body);
  assert.equal((await put('follow_up', { subject: 'Hola {{secreto}}', body: 'Texto' })).status, 400);
  assert.equal((await put('follow_up', { subject: 'Hola', body: 'Visita https://malo.test' })).status, 400);
  assert.equal((await put('follow_up', { subject: '', body: 'x' })).status, 400);
  assert.equal((await put('inexistente', { subject: 'a', body: 'b' })).status, 404);
  assert.equal((await put('follow_up', { subject: 'Hola {{empresa}}', body: 'Hola {{contacto}}, ¿cómo vas?' })).status, 200);
  assert.ok(get("SELECT 1 FROM platform_audit WHERE action='platform.retention.template_updated'"));

  // --- Tareas ---
  const createTask = (body) => request('POST', `${base}/tasks`, root, body);
  assert.equal((await createTask({ company_id: customerA.companyId, kind: 'raro' })).status, 400);
  assert.equal((await createTask({ company_id: customerA.companyId, kind: 'contact', due_at: 'mañana' })).status, 400);
  assert.equal((await createTask({ company_id: 99999, kind: 'contact' })).status, 404);
  assert.equal((await createTask({ company_id: platform.companyId, kind: 'contact' })).status, 404, 'empresa interna excluida');
  const created = await createTask({ company_id: customerA.companyId, kind: 'contact', due_at: '2026-11-01', note: '<b>Llamar</b> al dueño' });
  assert.equal(created.status, 201);
  assert.equal(get('SELECT note FROM retention_tasks WHERE id=?', created.data.id).note, 'Llamar al dueño');
  assert.equal((await createTask({ company_id: customerA.companyId, kind: 'contact' })).status, 409, 'sin duplicar tareas abiertas');
  await createTask({ company_id: customerB.companyId, kind: 'contact' });
  const onlyA = (await request('GET', `${base}/tasks?company_id=${customerA.companyId}`, root)).data.tasks;
  assert.equal(onlyA.length, 1);
  assert.equal(onlyA[0].company_id, customerA.companyId, 'las tareas de B no aparecen en A');
  assert.equal((await request('GET', `${base}/tasks`, root)).data.tasks.length, 2);
  assert.equal((await request('POST', `${base}/tasks/${created.data.id}/close`, root, { status: 'raro' })).status, 400);
  assert.equal((await request('POST', `${base}/tasks/${created.data.id}/close`, root, { status: 'done' })).status, 200);
  assert.equal((await request('POST', `${base}/tasks/${created.data.id}/close`, root, { status: 'done' })).status, 409);
  assert.equal((await request('POST', `${base}/tasks/9999/close`, root, {})).status, 404);
  for (const action of ['task_created', 'task_closed']) {
    assert.ok(get('SELECT 1 FROM platform_audit WHERE action=?', `platform.retention.${action}`), action);
  }

  // --- Vista previa y envío manual ---
  const preview = (await request('POST', `${base}/companies/${customerA.companyId}/preview`, root, { template_key: 'follow_up' })).data;
  assert.equal(preview.subject, 'Hola Cliente A');
  assert.match(preview.paragraphs[0], /Admin Cliente A/);
  assert.equal(preview.recipient.email.includes('a@cliente.test'), false);
  assert.equal(preview.recipient.email.startsWith('a***@'), true, 'el correo se muestra enmascarado');
  assert.equal(preview.blocked_reason, null);
  assert.equal(sentMail.length, 0, 'la vista previa no envía nada');

  const openTask = (await createTask({ company_id: customerA.companyId, kind: 'follow_up' })).data.id;
  const send = (companyId, extra = {}) => request('POST', `${base}/companies/${companyId}/send`, root, { template_key: 'follow_up', ...extra });
  const first = await send(customerA.companyId, { task_id: openTask });
  assert.equal(first.status, 200);
  assert.equal(sentMail.length, 1);
  assert.equal(sentMail[0].to, 'a@cliente.test');
  assert.match(sentMail[0].html, /retention\/opt-out\?token=/, 'el mensaje incluye el enlace de baja');
  assert.match(sentMail[0].text, /retention\/opt-out\?token=/);
  assert.equal(get('SELECT status FROM retention_tasks WHERE id=?', openTask).status, 'done');
  assert.equal(all('SELECT * FROM retention_contacts WHERE company_id=?', customerA.companyId).length, 1);
  assert.ok(get("SELECT 1 FROM platform_audit WHERE action='platform.retention.contact_sent' AND target_company_id=?", customerA.companyId));
  assert.equal((await send(customerA.companyId)).status, 200);
  const limited = await send(customerA.companyId);
  assert.equal(limited.status, 409, 'máximo de contactos en 90 días');
  assert.match(limited.data.error, /90 días/);
  assert.equal(sentMail.length, 2);

  // Sin administrador verificado, plantilla inactiva y falla de correo no registran contacto
  assert.equal((await send(noContact.companyId)).status, 409);
  run("UPDATE retention_templates SET active=0 WHERE key='at_risk'");
  assert.equal((await request('POST', `${base}/companies/${customerB.companyId}/send`, root, { template_key: 'at_risk' })).status, 409);
  setPlatformMailTransportForTests(async () => { throw new Error('smtp caído'); });
  assert.equal((await send(customerB.companyId)).status, 502);
  assert.equal(all('SELECT * FROM retention_contacts WHERE company_id=?', customerB.companyId).length, 0);
  setPlatformMailTransportForTests(async (_settings, message) => { sentMail.push(message); return {}; });

  // --- Baja pública ---
  assert.equal((await request('GET', '/public/retention/opt-out?token=basura')).status, 400);
  const optOut = await request('GET', `/public/retention/opt-out?token=${encodeURIComponent(signOptOutToken(customerB.companyId))}`);
  assert.equal(optOut.status, 200);
  assert.match(optOut.data, /no te enviaremos más mensajes/);
  assert.equal(get('SELECT marketing_opt_out FROM company_comm_prefs WHERE company_id=?', customerB.companyId).marketing_opt_out, 1);
  assert.equal(get('SELECT 1 FROM company_comm_prefs WHERE company_id=?', customerA.companyId), undefined, 'la baja de B no afecta a A');
  const blocked = await send(customerB.companyId);
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.error, /pidió no recibir/);
  const summary = (await request('GET', `${base}/companies/${customerB.companyId}`, root)).data;
  assert.equal(summary.opt_out, true);
  assert.equal(summary.can_contact, false);
});

test('nunca hay envío automático ni suspensión automática en el código de analítica', () => {
  const settings = get('SELECT auto_send_enabled, suspension_review_enabled FROM retention_settings WHERE id=1');
  assert.equal(settings.auto_send_enabled, 0);
  assert.equal(settings.suspension_review_enabled, 0);
  const folder = path.resolve(import.meta.dirname, '../src/analytics');
  for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(folder, file), 'utf8');
    assert.doesNotMatch(source, /mailer\.js|sendPlatformMail/, `${file} no debe enviar correos`);
    assert.doesNotMatch(source, /status\s*=\s*'canceled'|suspend/i, `${file} no debe suspender cuentas`);
  }
});

test('evaluar y medir no cambia suscripciones ni borra filas de negocio', async () => {
  const { runEvaluation } = await import('../src/analytics/evaluate.js');
  const { collectResourceUsage } = await import('../src/analytics/resources.js');
  const { companyId } = makeCompany('Inmutable SRL', { adminEmail: 'inmutable@cliente.test' });
  const contact = insert('contacts', { company_id: companyId, name: 'Cliente' });
  insert('sales_docs', { company_id: companyId, doc_type: 'invoice', status: 'open', contact_id: contact, date: '2020-01-01' });
  const { ensureCompanySubscription } = await import('../src/subscription.js');
  ensureCompanySubscription(companyId);
  const snapshot = () => JSON.stringify({
    subscription: get('SELECT plan_id, status FROM subscriptions WHERE company_id=?', companyId),
    sales: get('SELECT COUNT(*) n FROM sales_docs WHERE company_id=?', companyId).n,
    contacts: get('SELECT COUNT(*) n FROM contacts WHERE company_id=?', companyId).n,
    companies: get('SELECT COUNT(*) n FROM companies').n,
  });
  const before = snapshot();
  runEvaluation({ budgetMs: 10_000, batchSize: 100 });
  collectResourceUsage();
  assert.equal(snapshot(), before, 'la evaluación y la medición nunca modifican datos de negocio ni suscripciones');
  assert.ok(get('SELECT 1 FROM company_health WHERE company_id=?', companyId), 'la evaluación sí se ejecutó');
  assert.equal(get('SELECT status FROM subscriptions WHERE company_id=?', companyId).status,
    JSON.parse(before).subscription.status, 'la suscripción conserva su estado');
});

test('guía de inicio: refleja datos reales, solo para administradores y se completa sola', async () => {
  const { companyId, userId } = makeCompany('Guía SRL', { adminEmail: 'guia@cliente.test' });
  const token = session(userId);
  const guide = async () => (await request('GET', '/start-guide', token)).data;
  let state = await guide();
  assert.deepEqual(state.steps.map((step) => step.done), [false, false, false]);
  assert.equal(state.completed, false);
  run("UPDATE companies SET rnc='131849202' WHERE id=?", companyId);
  assert.deepEqual((await guide()).steps.map((step) => step.done), [true, false, false]);
  insert('items', { company_id: companyId, name: 'Producto', price: 10 });
  assert.deepEqual((await guide()).steps.map((step) => step.done), [true, true, false]);
  const contact = insert('contacts', { company_id: companyId, name: 'Cliente' });
  insert('sales_docs', { company_id: companyId, doc_type: 'invoice', status: 'draft', contact_id: contact, date: '2026-10-20' });
  assert.equal((await guide()).completed, false, 'un borrador no cuenta');
  insert('sales_docs', { company_id: companyId, doc_type: 'invoice', status: 'open', contact_id: contact, date: '2026-10-20' });
  state = await guide();
  assert.equal(state.completed, true);
  assert.equal((await request('GET', '/start-guide')).status, 401);

  const employee = insert('users', { company_id: companyId, name: 'Cajero', email: 'cajero@cliente.test', password_hash: 'x', role: 'user' });
  assert.equal((await request('GET', '/start-guide', session(employee))).status, 403, 'solo administradores');
});
