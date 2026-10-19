import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-billing-'));
process.env.DB_PATH = path.join(tempDir, 'billing.db');
process.env.PLATFORM_ADMIN_EMAILS = '';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { processSubscriptionNotices } = await import('../src/subscription.js');
const { getPaymentProvider, PaymentProviderError } = await import('../src/payments/providers.js');

function request(method, url, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: {
        ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      headers: {},
      setHeader(key, value) { this.headers[key] = value; },
      getHeader(key) { return this.headers[key]; },
      removeHeader(key) { delete this.headers[key]; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
      write() {},
      end(chunk) {
        let data = String(chunk || '{}');
        try { data = JSON.parse(data); } catch { /* PDF o respuesta de texto */ }
        resolve({ status: this.statusCode, headers: this.headers, data });
      },
    });
    app.handle(req, res, reject);
  });
}

async function register(email, name) {
  return request('POST', '/auth/register', {
    name: 'Administración', email, password: 'Strong-pass-22', company_name: name, accept_terms: true,
  });
}

const tinyPng = `data:image/png;base64,${Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')}`;
const reportBody = (reference) => ({ amount_usd: 25, paid_at: '2026-10-15', reference, proof: tinyPng });

test('O2: reporte manual, aislamiento, revisión, recibo, tope y avisos deduplicados', async (t) => {
  const customer = await register('billing-customer@example.test', 'Cliente cobros');
  const other = await register('billing-other@example.test', 'Otra empresa');
  assert.equal(customer.status, 201);
  assert.equal(other.status, 201);
  const cid = customer.data.user.company_id;

  assert.equal((await request('POST', '/subscription/payments', { ...reportBody('bad'), proof: 'data:image/png;base64,AAAA' }, customer.data.token)).status, 400);
  assert.equal((await request('POST', '/subscription/payments', { ...reportBody('bad'), amount_usd: 0 }, customer.data.token)).status, 400);
  for (let i = 0; i < 5; i++) {
    const submitted = await request('POST', '/subscription/payments', reportBody(`REF-${i}`), customer.data.token);
    assert.equal(submitted.status, 201);
  }
  assert.equal((await request('POST', '/subscription/payments', reportBody('REF-LIMIT'), customer.data.token)).status, 409);
  assert.equal((await request('GET', '/subscription/payments', undefined, other.data.token)).data.length, 0);

  const platform = await register('billing-root@example.test', 'Plataforma');
  process.env.PLATFORM_ADMIN_EMAILS = 'billing-root@example.test';
  run('UPDATE sessions SET mfa_verified_at=? WHERE token_hash=?', new Date().toISOString(), hashToken(platform.data.token));
  assert.equal((await request('GET', '/platform/billing/reports', undefined, other.data.token)).status, 403);
  assert.equal((await request('GET', '/platform/billing/reports', undefined, platform.data.token)).data.reports.length, 5);
  const rejectedReport = await request('POST', '/subscription/payments', reportBody('REF-REJECT'), other.data.token);
  assert.equal(rejectedReport.status, 201);
  const untouchedUntil = get('SELECT paid_until FROM subscriptions WHERE company_id=?', other.data.user.company_id).paid_until;
  const rejected = await request('POST', `/platform/billing/reports/${rejectedReport.data.id}/review`, { action: 'reject', note: 'Comprobante ilegible' }, platform.data.token);
  assert.equal(rejected.status, 200);
  assert.equal(get('SELECT paid_until FROM subscriptions WHERE company_id=?', other.data.user.company_id).paid_until, untouchedUntil);

  const settings = await request('PUT', '/platform/billing/settings', {
    bank_name: 'Banco de prueba', account_type: 'Ahorros', account_number: '000123', account_holder: 'DEVSDESIGN SRL',
    rnc: '132-87806-1', suggested_reference: 'RNC empresa', billing_email: 'cobros@example.test', currency: 'USD',
  }, platform.data.token);
  assert.equal(settings.status, 200);
  assert.equal((await request('GET', '/subscription/payment-methods', undefined, customer.data.token)).data.bank_name, 'Banco de prueba');

  const first = get("SELECT id FROM payment_reports WHERE company_id=? AND status='pending' ORDER BY id LIMIT 1", cid);
  const reviewed = await request('POST', `/platform/billing/reports/${first.id}/review`, { action: 'approve', note: 'Verificado' }, platform.data.token);
  assert.equal(reviewed.status, 200);
  assert.match(reviewed.data.receipt_number, /^REC-2026-\d{6}$/);
  assert.equal(get('SELECT status FROM payment_reports WHERE id=?', first.id).status, 'approved');
  assert.ok(get('SELECT paid_until FROM subscriptions WHERE company_id=?', cid).paid_until);
  assert.ok(all("SELECT id FROM platform_audit WHERE action='platform.payment_report.approved' AND target_company_id=?", cid).length);
  const ownHistory = await request('GET', '/subscription/payments', undefined, customer.data.token);
  assert.equal(ownHistory.data.find((payment) => payment.id === first.id).receipt_number, reviewed.data.receipt_number);
  const receipt = await request('GET', `/subscription/payments/${first.id}/receipt.pdf`, undefined, customer.data.token);
  assert.equal(receipt.status, 200);
  assert.ok(String(receipt.data).startsWith('%PDF'));
  assert.equal((await request('GET', `/subscription/payments/${first.id}/receipt.pdf`, undefined, other.data.token)).status, 404);

  const normalUser = await request('POST', '/users', { name: 'Segundo', email: 'second-seat@example.test', password: 'Strong-pass-22' }, customer.data.token);
  assert.equal(normalUser.status, 201);
  const blocked = await request('POST', '/users', { name: 'Tercero', email: 'third-seat@example.test', password: 'Strong-pass-22' }, customer.data.token);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'user_limit');

  const sent = [];
  const now = new Date();
  const cycle = get('SELECT cycle_anchor_date FROM subscriptions WHERE company_id=?', cid);
  const { cycleForDate } = await import('../src/subscription.js');
  const currentCycle = cycleForDate(cycle.cycle_anchor_date, now);
  const contact = get('SELECT id FROM contacts WHERE company_id=? LIMIT 1', cid);
  for (let i = 0; i < 80; i++) insert('sales_docs', {
    company_id: cid, doc_type: 'invoice', contact_id: contact.id, date: currentCycle.start,
    created_at: `${currentCycle.start}T10:00:00.000Z`, status: 'open', total: 1,
  });
  processSubscriptionNotices(now, (mail) => sent.push(mail));
  processSubscriptionNotices(now, (mail) => sent.push(mail));
  assert.equal(all("SELECT * FROM subscription_notices WHERE company_id=? AND kind='usage_80'", cid).length, 1);
  assert.equal(sent.filter((mail) => mail.to === 'billing-customer@example.test').length, 2);
});

test('O2: proveedor manual disponible y adaptadores pendientes lanzan NOT_IMPLEMENTED', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  assert.equal(getPaymentProvider().id, 'manual');
  assert.equal((await getPaymentProvider().createCheckout({}, {})).type, 'manual');
  for (const name of ['azul', 'cardnet', 'paypal', 'stripe']) {
    await assert.rejects(getPaymentProvider(name).createCheckout({}, {}), (error) => {
      assert.ok(error instanceof PaymentProviderError);
      assert.equal(error.code, 'NOT_IMPLEMENTED');
      return true;
    });
  }
});

test('el tope de usuarios cuenta invitaciones pendientes y la reactivación de usuarios', async () => {
  const mail = `seat-${Date.now()}@example.test`;
  const created = await request('POST', '/auth/register', { name: 'Dueño Cupos', email: mail, password: 'Strong-pass-22', company_name: 'Empresa Cupos', accept_terms: true });
  assert.equal(created.status, 201);
  const token = created.data.token;
  const cid = created.data.company.id;
  run('UPDATE plans SET max_users=3 WHERE code=?', 'free');
  // Dueño (1) + dos invitaciones pendientes (2) = 3 cupos ocupados.
  assert.equal((await request('POST', '/users', { name: 'Invitado Uno', email: `i1-${mail}` }, token)).status, 201);
  assert.equal((await request('POST', '/users', { name: 'Invitado Dos', email: `i2-${mail}` }, token)).status, 201);
  const blocked = await request('POST', '/users', { name: 'Invitado Tres', email: `i3-${mail}` }, token);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'user_limit');
  // Una invitación vencida libera su cupo.
  run("UPDATE user_invitations SET expires_at='2020-01-01T00:00:00.000Z' WHERE user_id=(SELECT id FROM users WHERE email=?)", `i2-${mail}`);
  assert.equal((await request('POST', '/users', { name: 'Invitado Tres', email: `i3-${mail}` }, token)).status, 201);
  // Con el plan lleno, reactivar a un usuario desactivado también se rechaza.
  const inactive = get('SELECT id FROM users WHERE email=?', `i2-${mail}`);
  const reactivate = await request('PUT', `/users/${inactive.id}`, { active: 1 }, token);
  assert.ok([400, 403].includes(reactivate.status), `reactivar con el plan lleno: ${reactivate.status}`);
  run('UPDATE plans SET max_users=2 WHERE code=?', 'free');
  assert.ok(cid > 0);
});
