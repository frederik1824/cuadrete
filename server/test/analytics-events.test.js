import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'analytics-events-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.PLATFORM_ADMIN_EMAILS = 'analytics-root@test.local';
process.env.MFA_ENCRYPTION_KEY = 'test-analytics-mfa-key-strong';
const { app } = await import('../src/index.js');
const { all, insert, get, run, tx } = await import('../src/db.js');
const { touchActivity, recordActivity } = await import('../src/analytics/events.js');
const { businessDay } = await import('../src/analytics/constants.js');
const { hashToken } = await import('../src/lib.js');
const { addMovement, computeLines } = await import('../src/lib.js');
const { backfillCompany } = await import('../src/analytics/backfill.js');
const { createSalesDoc } = await import('../src/routes/sales.js');
const { createPayment } = await import('../src/routes/money.js');
after(() => rmSync(dir, { recursive: true, force: true }));

function request(method, url, token = null, body = undefined) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload.length ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload.length ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, reject);
  });
}
function decodeBase32(secret) {
  let bits = 0; let value = 0; const bytes = [];
  for (const char of secret) { value = (value << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char); bits += 5; if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(bytes);
}
function totp(secret, step = Math.floor(Date.now() / 30_000)) {
  const input = Buffer.alloc(8); input.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac('sha1', decodeBase32(secret)).update(input).digest(); const offset = digest.at(-1) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('touchActivity hace upsert diario barato y seguro por empresa', (t) => {
  const cid = insert('companies', { name: 'Empresa A' });
  const started = performance.now();
  for (let i = 0; i < 1000; i++) assert.equal(touchActivity(cid, 'sales', { significant: true, at: '2026-04-03T12:00:00.000Z' }), true);
  assert.ok(performance.now() - started < 1000, '1000 upserts deben completarse en menos de un segundo');
  const daily = get('SELECT ops_count,significant_ops,modules_mask FROM company_activity_daily WHERE company_id=? AND day=?', cid, '2026-04-03');
  assert.deepEqual({ ...daily }, { ops_count: 1000, significant_ops: 1000, modules_mask: 1 });
  assert.equal(get('SELECT COUNT(*) n FROM company_activity_daily WHERE company_id=?', cid).n, 1);
  for (let i = 0; i < 10; i++) recordActivity(cid, 'first_sale', { dedupeKey: 'milestone:first_sale' });
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='first_sale'", cid).n, 1);
  for (let i = 0; i < 7; i++) {
    touchActivity(cid, 'sales', { significant: true, at: '2026-04-04T12:00:00.000Z' });
    recordActivity(cid, 'first_sale', { dedupeKey: 'milestone:first_sale' });
  }
  assert.equal(get("SELECT significant_ops FROM company_activity_daily WHERE company_id=? AND day='2026-04-04'", cid).significant_ops, 7);
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='first_sale'", cid).n, 1);
});

test('día DR, movimientos derivados y caché de hitos respetan transacciones', (t) => {
  assert.equal(businessDay('2026-10-20T01:30:00.000Z'), '2026-10-19', '21:30 en RD pertenece al 19');
  assert.equal(businessDay('2026-10-20T04:30:00.000Z'), '2026-10-20', '00:30 en RD pertenece al 20');
  const cid = insert('companies', { name: 'Empresa horario' });
  touchActivity(cid, 'inventory', { significant: false, countOp: false, at: '2026-10-20T01:30:00.000Z' });
  const row = get('SELECT day,ops_count,significant_ops,modules_mask FROM company_activity_daily WHERE company_id=?', cid);
  assert.deepEqual({ ...row }, { day: '2026-10-19', ops_count: 0, significant_ops: 0, modules_mask: 8 });
  assert.throws(() => tx(() => { touchActivity(cid, 'sales', { significant: true, at: '2026-10-20T04:30:00Z' }); recordActivity(cid, 'first_sale', { dedupeKey: 'milestone:rollback-check' }); throw new Error('rollback'); }));
  assert.equal(get("SELECT COUNT(*) n FROM company_activity_daily WHERE company_id=? AND day='2026-10-20'", cid).n, 0);
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND dedupe_key='milestone:rollback-check'", cid).n, 0);
  assert.equal(recordActivity(cid, 'first_sale', { dedupeKey: 'milestone:rollback-check' }), true);
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND dedupe_key='milestone:rollback-check'", cid).n, 1);
});

test('backfill asigna la actividad al día de negocio de República Dominicana', () => {
  const cid = insert('companies', { name: 'Empresa backfill DR', created_at: '2025-01-01T00:00:00.000Z' });
  const contact = insert('contacts', { company_id: cid, name: 'Cliente histórico', is_client: 1 });
  insert('sales_docs', { company_id: cid, doc_type: 'invoice', contact_id: contact, date: '2026-05-01', created_at: '2026-05-01T01:30:00.000Z' });
  backfillCompany(cid);
  const daily = get('SELECT day,significant_ops FROM company_activity_daily WHERE company_id=?', cid);
  assert.deepEqual({ ...daily }, { day: '2026-04-30', significant_ops: 1 });
});

test('flujos HTTP registran hitos, ventas, POS, pagos, compra, reporte y configuración sin datos sensibles', async (t) => {
  const registered = await request('POST', '/auth/register', null, { name: 'Admin analítica', email: 'owner-analytics@test.local', password: 'Strong-secret-123', company_name: 'Compañía privada', rnc: '131000000', accept_terms: true });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const cid = registered.data.user.company_id;
  const token = registered.data.token;
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='registered' AND module='settings' AND dedupe_key='milestone:registered'", cid));
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='user_registered' AND module='settings'", cid));
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type IN ('first_contact','first_item','configured')", cid).n, 0, 'datos predeterminados no crean hitos propios');
  const invitedUser = insert('users', { company_id: cid, name: 'Usuario invitado', email: 'invite-analytics@test.local', password_hash: 'unused', role: 'user', active: 0 });
  const invitationToken = 'analytics-invitation-token';
  insert('user_invitations', { user_id: invitedUser, token_hash: hashToken(invitationToken), expires_at: new Date(Date.now() + 60_000).toISOString() });
  const acceptedInvite = await request('POST', '/auth/accept-invitation', null, { token: invitationToken, password: 'Invitation-pass-123' });
  assert.equal(acceptedInvite.status, 200);
  assert.ok(get('SELECT 1 FROM activity_events WHERE company_id=? AND user_id=? AND event_type=? AND module=?', cid, invitedUser, 'user_registered', 'settings'));
  const mfaSetup = await request('POST', '/auth/mfa/setup', token, {});
  assert.equal(mfaSetup.status, 200);
  const currentStep = Math.floor(Date.now() / 30_000);
  assert.equal((await request('POST', '/auth/mfa/enable', token, { code: totp(mfaSetup.data.secret, currentStep - 1) })).status, 200);
  const loginChallenge = await request('POST', '/auth/login', null, { email: 'owner-analytics@test.local', password: 'Strong-secret-123' });
  assert.equal(loginChallenge.status, 200);
  assert.equal(loginChallenge.data.mfa_required, true);
  const login = await request('POST', '/auth/login/mfa', null, { mfa_token: loginChallenge.data.mfa_token, code: totp(mfaSetup.data.secret, currentStep) });
  assert.equal(login.status, 200);
  const loginToken = login.data.token;
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='first_login' AND module='settings' AND dedupe_key=?", cid, `first_login:${registered.data.user.id}`));
  assert.equal(get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n, 0, 'login no cuenta como operación significativa');

  const createdItem = await request('POST', '/items', loginToken, { type: 'service', name: 'Servicio propio analítica', price: 10 });
  assert.equal(createdItem.status, 201, JSON.stringify(createdItem.data));
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='first_item'", cid).n, 1);
  const createdContact = await request('POST', '/contacts', loginToken, { name: 'Cliente propio analítica', is_client: 1 });
  assert.equal(createdContact.status, 201, JSON.stringify(createdContact.data));
  const client = createdContact.data;
  const anotherClient = await request('POST', '/contacts', loginToken, { name: 'Segundo cliente propio', is_client: 1 });
  assert.equal(anotherClient.status, 201);
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='first_contact'", cid).n, 1);
  const service = createdItem.data;
  const product = await request('POST', '/items', loginToken, { type: 'product', name: 'Producto ajuste analítica', price: 10, cost: 1, track_inventory: 1, allow_negative: 1 });
  assert.equal(product.status, 201);
  const warehouse = get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', cid).id;
  tx(() => addMovement(cid, { item_id: product.data.id, date: '2026-10-20', quantity: 10, ref_type: 'adjustment', ref_id: 93110, note: 'existencia inicial', warehouse_id: warehouse }));
  const lines = Array.from({ length: 5 }, () => ({ item_id: product.data.id, quantity: 1, price: 10 }));
  const firstDay = businessDay(new Date());
  const beforeSales = get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n;
  const invoice = await request('POST', '/sales/invoice', loginToken, { contact_id: client.id, lines });
  assert.equal(invoice.status, 201, JSON.stringify(invoice.data));
  assert.equal(get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n - beforeSales, 1);
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='first_sale'", cid).n, 1);
  assert.equal(get("SELECT module FROM activity_events WHERE company_id=? AND event_type='first_sale'", cid).module, 'sales');
  const secondSale = await request('POST', '/sales/invoice', loginToken, { contact_id: client.id, lines: [{ item_id: service.id, quantity: 1, price: 10 }] });
  assert.equal(secondSale.status, 201, JSON.stringify(secondSale.data));
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='first_sale'", cid).n, 1, 'ventas posteriores no duplican el hito');
  const account = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash' LIMIT 1", cid);
  const beforePayment = get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n;
  const paid = await request('POST', '/payments/in', loginToken, { contact_id: client.id, account_id: account.id, allocations: [{ doc_id: invoice.data.id, amount: invoice.data.total }] });
  assert.equal(paid.status, 201, JSON.stringify(paid.data));
  assert.equal(get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n - beforePayment, 1);
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='first_payment' AND module='payments'", cid));
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='first_payment'", cid).n, 1);
  const provider = get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1', cid);
  const beforePurchase = get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n;
  const bill = await request('POST', '/purchases/bill', loginToken, { contact_id: provider.id, lines: [{ item_id: service.id, quantity: 1, price: 7 }] });
  assert.equal(bill.status, 201, JSON.stringify(bill.data));
  assert.equal(get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n - beforePurchase, 1);
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='first_purchase' AND module='purchases'", cid));
  const repeatedBill = await request('POST', '/purchases/bill', loginToken, { contact_id: provider.id, lines: [{ item_id: service.id, quantity: 1, price: 7 }] });
  assert.equal(repeatedBill.status, 201, JSON.stringify(repeatedBill.data));
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='first_purchase'", cid).n, 1);
  const beforeExpense = get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n;
  const expense = await request('POST', '/purchases/minor_expense', loginToken, { contact_id: provider.id, account_id: account.id, lines: [{ item_id: service.id, quantity: 1, price: 5 }] });
  assert.equal(expense.status, 201, JSON.stringify(expense.data));
  assert.equal(get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n - beforeExpense, 1, 'gasto menor y su pago automático cuentan una operación');

  const report = await request('GET', '/reports/sales-by-client', loginToken);
  assert.equal(report.status, 200);
  assert.equal((await request('GET', '/reports/sales-by-client', loginToken)).status, 200);
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='first_report'", cid).n, 1);
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='first_report' AND module='reports'", cid));
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='first_item'", cid));
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='first_contact'", cid));
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='configured' AND module='settings'", cid));
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='configured'", cid).n, 1);
  assert.equal((await request('PUT', '/company/ui-mode', loginToken, { mode: 'simple' })).status, 200);
  assert.equal((await request('PUT', '/company/ui-mode', loginToken, { mode: 'simple' })).status, 200);
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='mode_changed'", cid).n, 1, 'modo sin cambio no vuelve a emitir hito');
  assert.equal(get("SELECT meta FROM activity_events WHERE company_id=? AND event_type='mode_changed'", cid).meta, '{"to":"simple"}');
  assert.equal(get("SELECT COUNT(*) n FROM company_activity_daily WHERE company_id=? AND day=?", cid, firstDay).n, 1);
  const eventRows = all('SELECT * FROM activity_events WHERE company_id=?', cid);
  const dailyRows = all('SELECT * FROM company_activity_daily WHERE company_id=?', cid);
  for (const row of eventRows) {
    assert.ok(row.occurred_at.endsWith('Z') && Number.isFinite(Date.parse(row.occurred_at)), `${row.event_type} conserva instante UTC ISO`);
    assert.ok(Buffer.byteLength(row.meta || '', 'utf8') <= 500);
    for (const secret of ['131000000', 'owner-analytics@test.local', 'Cliente propio analítica', String(invoice.data.total)]) assert.ok(!(row.meta || '').includes(secret), `meta no debe contener ${secret}`);
  }
  assert.ok(dailyRows.every((row) => Object.keys(row).every((key) => !/amount|total|email|rnc|contact/i.test(key))));

  const beforePos = get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n;
  const cash = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash' LIMIT 1", cid).id;
  const card = insert('bank_accounts', { company_id: cid, name: 'Tarjeta analítica', type: 'bank' });
  const invoiceTemplate = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND active=1 ORDER BY is_default DESC,id LIMIT 1", cid).id;
  const posRegister = await request('POST', '/pos/registers', loginToken, { name: 'Caja analítica', cash_account_id: cash, card_account_id: card, warehouse_id: warehouse, template_id: invoiceTemplate, default_contact_id: client.id });
  assert.equal(posRegister.status, 201, JSON.stringify(posRegister.data));
  const shift = await request('POST', '/pos/shifts', loginToken, { register_id: posRegister.data.id, opening_amount: 0 });
  assert.equal(shift.status, 201, JSON.stringify(shift.data));
  const posLine = { item_id: service.id, quantity: 1, price: 10 };
  const posTotal = computeLines(cid, [posLine]).total;
  const posSale = await request('POST', '/pos/sales', loginToken, { shift_id: shift.data.id, contact_id: client.id, lines: [posLine], payments: [{ method: 'cash', amount: posTotal / 2 }, { method: 'card', amount: posTotal / 2 }] });
  assert.equal(posSale.status, 201, JSON.stringify(posSale.data));
  assert.equal(get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n - beforePos, 1, 'POS con dos pagos cuenta una sola operación');
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='first_pos_sale' AND module='pos'", cid));
  assert.equal(get('SELECT COUNT(*) n FROM payments WHERE company_id=? AND shift_id=?', cid, shift.data.id).n, 2);

  const beforeAdjust = get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n;
  tx(() => addMovement(cid, { item_id: product.data.id, date: '2026-10-20', quantity: 3, ref_type: 'adjustment', ref_id: 93111, note: 'prueba', warehouse_id: warehouse }));
  assert.equal(get('SELECT COALESCE(SUM(significant_ops),0) n FROM company_activity_daily WHERE company_id=?', cid).n - beforeAdjust, 1, 'ajuste real cuenta una vez');
  assert.ok(get("SELECT 1 FROM activity_events WHERE company_id=? AND event_type='first_inventory' AND module='inventory'", cid));

  const salesCountBeforeRollback = get('SELECT COUNT(*) n FROM sales_docs WHERE company_id=?', cid).n;
  const opsBeforeRollback = get('SELECT COALESCE(SUM(ops_count),0) n FROM company_activity_daily WHERE company_id=?', cid).n;
  assert.throws(() => tx(() => { createSalesDoc(cid, registered.data.user.id, 'invoice', { contact_id: client.id, lines: [{ item_id: service.id, quantity: 1, price: 2 }] }); throw new Error('forzar rollback de factura'); }));
  assert.equal(get('SELECT COUNT(*) n FROM sales_docs WHERE company_id=?', cid).n, salesCountBeforeRollback);
  assert.equal(get('SELECT COALESCE(SUM(ops_count),0) n FROM company_activity_daily WHERE company_id=?', cid).n, opsBeforeRollback);
  const paymentCountBeforeRollback = get('SELECT COUNT(*) n FROM payments WHERE company_id=?', cid).n;
  assert.throws(() => tx(() => { createPayment(cid, registered.data.user.id, 'in', { contact_id: client.id, account_id: account.id, allocations: [{ doc_id: secondSale.data.id, amount: 1 }] }); throw new Error('forzar rollback de pago'); }));
  assert.equal(get('SELECT COUNT(*) n FROM payments WHERE company_id=?', cid).n, paymentCountBeforeRollback);
  assert.equal(get('SELECT COALESCE(SUM(ops_count),0) n FROM company_activity_daily WHERE company_id=?', cid).n, opsBeforeRollback);

  const oldPlan = get('SELECT plan_id FROM subscriptions WHERE company_id=?', cid).plan_id;
  const newPlan = get('SELECT id,code FROM plans WHERE active=1 AND id<>? ORDER BY id LIMIT 1', oldPlan);
  assert.ok(newPlan, 'hay un plan alternativo para probar cambio');
  const platformUser = insert('users', { company_id: cid, name: 'Operador plataforma', email: 'analytics-root@test.local', password_hash: 'unused', role: 'admin' });
  const platformToken = 'analytics-platform-token';
  insert('sessions', { token: hashToken(platformToken), token_hash: hashToken(platformToken), user_id: platformUser, mfa_verified_at: new Date().toISOString() });
  const changedPlan = await request('PUT', `/platform/companies/${cid}/subscription`, platformToken, { plan_id: newPlan.id });
  assert.equal(changedPlan.status, 200, JSON.stringify(changedPlan.data));
  assert.equal((await request('PUT', `/platform/companies/${cid}/subscription`, platformToken, { plan_id: newPlan.id })).status, 200);
  const planEvent = get("SELECT event_type,meta FROM activity_events WHERE company_id=? AND event_type='plan_changed'", cid);
  assert.equal(get("SELECT COUNT(*) n FROM activity_events WHERE company_id=? AND event_type='plan_changed'", cid).n, 1);
  assert.equal(planEvent.event_type, 'plan_changed');
  assert.deepEqual(JSON.parse(planEvent.meta), { from_plan_code: get('SELECT code FROM plans WHERE id=?', oldPlan).code, to_plan_code: newPlan.code });

  // Fallo completo del almacén de hitos: ventas, cobros y compras conservan su transacción del ERP.
  run('DROP TABLE activity_events');
  run('DROP TABLE company_activity_daily');
  const untrackedInvoice = await request('POST', '/sales/invoice', token, { contact_id: client.id, lines: [{ item_id: service.id, quantity: 1, price: 3 }] });
  assert.equal(untrackedInvoice.status, 201, JSON.stringify(untrackedInvoice.data));
  const untrackedPayment = await request('POST', '/payments/in', token, { contact_id: client.id, account_id: account.id, allocations: [{ doc_id: untrackedInvoice.data.id, amount: untrackedInvoice.data.total }] });
  assert.equal(untrackedPayment.status, 201, JSON.stringify(untrackedPayment.data));
  const untrackedBill = await request('POST', '/purchases/bill', token, { contact_id: provider.id, lines: [{ item_id: service.id, quantity: 1, price: 4 }] });
  assert.equal(untrackedBill.status, 201, JSON.stringify(untrackedBill.data));
  assert.ok(get('SELECT id FROM sales_docs WHERE id=?', untrackedInvoice.data.id));
  assert.ok(get('SELECT id FROM payments WHERE id=?', untrackedPayment.data.id));
  assert.ok(get('SELECT id FROM purchase_docs WHERE id=?', untrackedBill.data.id));
});
