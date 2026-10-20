import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-reviews-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.PLATFORM_ADMIN_EMAILS = 'platform@reviews.test';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { reviewEligibility } = await import('../src/reviews.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');
setPlatformMailTransportForTests(async () => {});
let serial = 0;
let requestNumber = 0;
let platformAccount = null;
after(() => rmSync(tempDir, { recursive: true, force: true }));

function request(method, url, token, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
      },
      socket: { remoteAddress: `127.0.0.${(++requestNumber % 250) + 1}` },
      httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      getHeader(name) { return this.headers[name]; },
      removeHeader(name) { delete this.headers[name]; },
      set(name, value) { this.headers[name] = value; return this; },
      writeHead(status) { this.statusCode = status; },
      write() {},
      end(chunk) {
        let data;
        try { data = JSON.parse(String(chunk)); } catch { data = String(chunk); }
        resolve({ status: this.statusCode, data, headers: this.headers });
      },
    });
    app.handle(req, res, (error) => resolve({ status: 500, data: String(error) }));
  });
}

async function createAccount(role = 'admin') {
  const id = ++serial;
  const email = `review-${id}@example.test`;
  const result = await request('POST', '/auth/register', null, {
    name: `Persona ${id}`,
    email,
    password: 'clave-segura-123',
    company_name: `Empresa ${id}`,
    accept_terms: true,
  });
  assert.equal(result.status, 201);
  const userId = get('SELECT id FROM users WHERE email=?', email).id;
  if (role !== 'admin') run('UPDATE users SET role=? WHERE id=?', role, userId);
  return { ...result.data, email, userId, companyId: result.data.company.id };
}

function makeEligible(account, ageDays = 7) {
  const created = new Date(Date.now() - ageDays * 86400000).toISOString();
  run('UPDATE companies SET created_at=? WHERE id=?', created, account.companyId);
  const contactId = insert('contacts', { company_id: account.companyId, name: `Cliente ${account.userId}` });
  insert('sales_docs', {
    company_id: account.companyId,
    doc_type: 'invoice',
    contact_id: contactId,
    date: new Date().toISOString().slice(0, 10),
    status: 'open',
  });
}

function validReview(overrides = {}) {
  return {
    rating: 5,
    body: 'La organización de mi negocio mejoró mucho.',
    display_name: 'María Pérez',
    display_role: 'Administradora',
    show_company: false,
    company_label: '',
    consent_public: true,
    ...overrides,
  };
}

function sessionFor(userId, verified = false) {
  const token = `review-session-${userId}-${verified ? 'verified' : 'plain'}`;
  insert('sessions', {
    token,
    token_hash: hashToken(token),
    user_id: userId,
    expires_at: new Date(Date.now() + 3600000).toISOString(),
    mfa_verified_at: verified ? new Date().toISOString() : null,
  });
  return token;
}

async function createPlatformAccount() {
  if (platformAccount) return platformAccount;
  const companyId = insert('companies', { name: 'Plataforma CUÁDRATE' });
  const userId = insert('users', {
    company_id: companyId,
    name: 'Plataforma',
    email: 'platform@reviews.test',
    password_hash: 'unused',
    role: 'admin',
    active: 1,
  });
  platformAccount = { companyId, userId, token: sessionFor(userId, true), plainToken: sessionFor(userId, false) };
  return platformAccount;
}

function addReview(account, status = 'pending') {
  return insert('reviews', {
    company_id: account.companyId,
    user_id: account.userId,
    rating: 5,
    body: 'La organización de mi negocio mejoró mucho.',
    display_name: 'María Pérez',
    display_role: null,
    show_company: 0,
    company_label: null,
    consent_public: 1,
    status,
  });
}

test('elegibilidad respeta antigüedad, actividad, reseña, recordatorios y empresa interna', async () => {
  const account = await createAccount();
  makeEligible(account, 6);
  const user = get('SELECT * FROM users WHERE id=?', account.userId);
  assert.equal(reviewEligibility(user, new Date()).reason, 'age');
  makeEligible(account, 7);
  assert.equal(reviewEligibility(user, new Date()).eligible, true);

  const reviewId = addReview(account);
  assert.equal(reviewEligibility(user, new Date()).reason, 'reviewed');
  run('DELETE FROM reviews WHERE id=?', reviewId);
  run('INSERT INTO review_prompts(user_id,state,until) VALUES(?,?,?)',
    user.id, 'snoozed', new Date(Date.now() + 86400000).toISOString());
  assert.equal(reviewEligibility(user, new Date()).reason, 'snoozed');
  run('UPDATE review_prompts SET state=?,until=NULL WHERE user_id=?', 'dismissed', user.id);
  assert.equal(reviewEligibility(user, new Date()).reason, 'dismissed');
  run('DELETE FROM review_prompts WHERE user_id=?', user.id);

  const withoutActivity = await createAccount();
  run('UPDATE companies SET created_at=? WHERE id=?',
    new Date(Date.now() - 8 * 86400000).toISOString(), withoutActivity.companyId);
  assert.equal(reviewEligibility(get('SELECT * FROM users WHERE id=?', withoutActivity.userId)).reason, 'activity');
  const email = process.env.PLATFORM_ADMIN_EMAILS;
  process.env.PLATFORM_ADMIN_EMAILS = `${email},${account.email}`;
  assert.equal(reviewEligibility(user).reason, 'internal');
  process.env.PLATFORM_ADMIN_EMAILS = email;

  const employee = await createAccount('user');
  makeEligible(employee);
  assert.equal(reviewEligibility(get('SELECT * FROM users WHERE id=?', employee.userId)).reason, 'admin');
});

test('validación rechaza enlaces, datos de contacto, longitudes y ratings', async () => {
  const invalidCases = [
    { body: 'Entra a https://ejemplo.com para más información.' },
    { body: 'Consulta más en ejemplo.com para más información.' },
    { body: 'Visita www.ejemplo.com para más información.' },
    { body: 'Escríbeme a persona@example.test si tienes dudas.' },
    { body: 'Puedes llamarme al 809-555-1234 para conversar.' },
    { body: 'Muy bien.' },
    { rating: 6 },
  ];
  for (const [index, override] of invalidCases.entries()) {
    const account = await createAccount();
    makeEligible(account);
    const response = await request('POST', '/reviews', account.token, validReview(override));
    assert.equal(response.status, 400, `caso ${index + 1}`);
  }
});

test('el filtro no confunde puntos, montos ni años con enlaces o teléfonos', async () => {
  const bodies = [
    'Bien.Gracias por ayudarme a organizar mejor mi negocio.',
    'Ok.Pero ahora puedo revisar mis cuentas con más calma.',
    'El cálculo de 3.5 me ayuda a entender mejor mis costos.',
    'Puedo registrar RD$ 1,500,000 sin complicarme con los reportes.',
    'Comparo los años 2026 2027 2028 para entender mis resultados.',
  ];
  for (const body of bodies) {
    const account = await createAccount();
    makeEligible(account);
    const response = await request('POST', '/reviews', account.token, validReview({ body }));
    assert.equal(response.status, 200, body);
  }
});

test('crear, editar y moderar reseñas registra estados y bitácora', async () => {
  const platform = await createPlatformAccount();
  for (const action of ['approve', 'reject', 'hide']) {
    const account = await createAccount();
    makeEligible(account);
    const created = await request('POST', '/reviews', account.token, validReview());
    assert.equal(created.status, 200);
    assert.equal(created.data.review.status, 'pending');
    const id = created.data.review.id;
    let expectedUpdatedAt = created.data.review.updated_at;
    if (action === 'approve') {
      const edit = await request('POST', '/reviews', account.token,
        validReview({ body: 'La experiencia de uso ahora es mucho mejor.' }));
      assert.equal(edit.data.review.status, 'pending');
      const staleModeration = await request('POST', `/platform/reviews/${id}/moderate`, platform.token,
        { action, expected_updated_at: expectedUpdatedAt });
      assert.equal(staleModeration.status, 409);
      assert.match(staleModeration.data.error || staleModeration.data.message, /cambió/i);
      expectedUpdatedAt = edit.data.review.updated_at;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const revised = await request('POST', '/reviews', account.token,
          validReview({ body: `La experiencia sigue mejorando mucho, prueba ${attempt}.` }));
        expectedUpdatedAt = revised.data.review.updated_at;
      }
      const limited = await request('POST', '/reviews', account.token, validReview());
      assert.equal(limited.status, 429);
    }
    const result = await request('POST', `/platform/reviews/${id}/moderate`, platform.token,
      { action, note: 'Revisión manual.', expected_updated_at: expectedUpdatedAt });
    assert.equal(result.status, 200);
    assert.equal(result.data.status, { approve: 'approved', reject: 'rejected', hide: 'hidden' }[action]);
    const auditAction = { approve: 'approved', reject: 'rejected', hide: 'hidden' }[action];
    assert.ok(get('SELECT id FROM platform_audit WHERE action=?', `platform.review.${auditAction}`));
  }
});

test('permisos limitan envío y moderación y requieren superadministrador con 2FA', async () => {
  const platform = await createPlatformAccount();
  const employee = await createAccount('user');
  makeEligible(employee);
  assert.equal((await request('POST', '/reviews', employee.token, validReview())).status, 403);
  const account = await createAccount();
  makeEligible(account);
  const reviewId = addReview(account);
  const plainPlatform = await request('GET', '/platform/reviews?status=pending', platform.plainToken);
  assert.equal(plainPlatform.status, 403);
  const nonAdminModeration = await request('POST', `/platform/reviews/${reviewId}/moderate`,
    account.token, {
      action: 'approve',
      expected_updated_at: get('SELECT updated_at FROM reviews WHERE id=?', reviewId).updated_at,
    });
  const adminModeration = await request('POST', `/platform/reviews/${reviewId}/moderate`,
    platform.token, {
      action: 'approve',
      expected_updated_at: get('SELECT updated_at FROM reviews WHERE id=?', reviewId).updated_at,
    });
  assert.equal(nonAdminModeration.status, 403);
  assert.equal(adminModeration.status, 200);

  const other = await createAccount();
  const otherId = addReview(other);
  await request('DELETE', '/reviews/mine', account.token);
  assert.ok(get('SELECT id FROM reviews WHERE id=?', otherId), 'un usuario no puede borrar la reseña ajena');
});

test('API pública y notificaciones reflejan aprobación y consentimiento', async () => {
  const before = await request('GET', '/public/reviews');
  const account = await createAccount();
  makeEligible(account);
  const prompt = await request('GET', '/notifications', account.token);
  assert.ok(prompt.data.notifications.some((item) => item.category_key === 'review' && item.link === '/resena'));
  const created = await request('POST', '/reviews', account.token,
    validReview({ show_company: true, company_label: 'Empresa visible' }));
  assert.equal(created.status, 200);
  const afterSubmit = await request('GET', '/notifications', account.token);
  assert.ok(!afterSubmit.data.notifications.some((item) => item.category_key === 'review'));

  const pendingPublic = await request('GET', '/public/reviews');
  assert.deepEqual(pendingPublic.data, before.data);
  const id = created.data.review.id;
  const platform = await createPlatformAccount();
  await request('POST', `/platform/reviews/${id}/moderate`, platform.token,
    { action: 'approve', expected_updated_at: created.data.review.updated_at });
  const approved = await request('GET', '/public/reviews');
  assert.equal(approved.status, 200);
  assert.equal(approved.headers['Cache-Control'], 'public, max-age=60');
  assert.equal(approved.data.length, before.data.length + 1);
  const publicReview = approved.data.find((review) => review.id === id);
  assert.equal(publicReview.company_label, 'Empresa visible');
  for (const key of ['company_id', 'user_id', 'admin_note', 'email', 'reviewed_by']) {
    assert.equal(key in publicReview, false);
  }

  const dismissed = await createAccount();
  makeEligible(dismissed);
  await request('POST', '/reviews/prompt', dismissed.token, { action: 'dismiss' });
  const dismissedNotifications = await request('GET', '/notifications', dismissed.token);
  assert.ok(!dismissedNotifications.data.notifications.some((item) => item.category_key === 'review'));

  const snoozed = await createAccount();
  makeEligible(snoozed);
  await request('POST', '/reviews/prompt', snoozed.token, { action: 'snooze' });
  const promptState = get('SELECT state, until FROM review_prompts WHERE user_id=?', snoozed.userId);
  assert.equal(promptState.state, 'snoozed');
  assert.ok(Date.parse(promptState.until) - Date.now() > 13 * 86400000);
  const snoozedNotifications = await request('GET', '/notifications', snoozed.token);
  assert.ok(!snoozedNotifications.data.notifications.some((item) => item.category_key === 'review'));
});

test('el borrado definitivo de cuenta elimina sus reseñas', async () => {
  const account = await createAccount();
  const reviewId = addReview(account, 'approved');
  const result = await request('POST', '/account/delete', account.token, {
    password: 'clave-segura-123',
    confirm: 'ELIMINAR MI CUENTA',
  });
  assert.equal(result.status, 200);
  assert.equal(get('SELECT id FROM reviews WHERE id=?', reviewId), undefined);
});
