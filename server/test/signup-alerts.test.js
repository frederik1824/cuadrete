import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'signup-alerts-'));
process.env.DB_PATH = path.join(dir, 'db.sqlite');
process.env.PLATFORM_ADMIN_EMAILS = 'alerts-root@test.invalid';
const { app } = await import('../src/index.js');
const { insert, get, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');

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
      statusCode: 200, headers: {}, setHeader(n, v) { this.headers[n] = v; }, getHeader(n) { return this.headers[n]; },
      removeHeader(n) { delete this.headers[n]; }, writeHead(s) { this.statusCode = s; }, write() {},
      end(chunk) { let data; try { data = JSON.parse(String(chunk)); } catch { data = String(chunk); } resolve({ status: this.statusCode, data }); },
    });
    app.handle(req, res, (error) => resolve({ status: error?.status || 500, data: { error: error?.message } }));
  });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

test('un registro nuevo avisa a la plataforma por correo y en la campana, sin tocar al resto', async (t) => {
  const mail = [];
  setPlatformMailTransportForTests(async (_settings, message) => { mail.push(message); return {}; });
  t.after(() => { setPlatformMailTransportForTests(null); rmSync(dir, { recursive: true, force: true }); });

  const platformCompany = insert('companies', { name: 'Plataforma' });
  const root = insert('users', { company_id: platformCompany, name: 'Root', email: 'alerts-root@test.invalid',
    password_hash: 'x', role: 'admin' });
  insert('sessions', { token: hashToken('root-token'), token_hash: hashToken('root-token'), user_id: root,
    mfa_verified_at: new Date().toISOString() });
  insert('sessions', { token: hashToken('root-no-mfa'), token_hash: hashToken('root-no-mfa'), user_id: root });

  const bell = async (token) => (await request('GET', '/notifications', token)).data.notifications || [];
  assert.equal((await bell('root-token')).some((item) => item.category_key === 'platform_signup'), false,
    'sin registros no hay aviso (la empresa interna no cuenta)');

  const registered = await request('POST', '/auth/register', '', {
    name: 'Ana Pérez', email: 'ana@nuevo.test', password: 'clave-segura-123', company_name: 'Colmado Nuevo',
    rnc: '131849202', accept_terms: true,
  });
  assert.equal(registered.status, 201);
  await flush();

  // Toda cuenta nueva entra directamente al plan Gratis y activa
  const subscription = get(`SELECT p.code, s.status FROM subscriptions s JOIN plans p ON p.id=s.plan_id
    JOIN companies c ON c.id=s.company_id WHERE c.name='Colmado Nuevo'`);
  assert.deepEqual({ ...subscription }, { code: 'free', status: 'active' });

  // Correo: uno para la persona que se registra y otro para el superadministrador
  const alert = mail.find((message) => message.to === 'alerts-root@test.invalid');
  assert.ok(alert, 'llegó el aviso al superadministrador');
  assert.match(alert.subject, /Nuevo registro en CUÁDRATE: Colmado Nuevo/);
  assert.match(alert.text, /RNC: 131849202/);
  assert.match(alert.text, /ana@nuevo\.test/);
  assert.ok(mail.some((message) => message.to === 'ana@nuevo.test'), 'la persona recibe su verificación');

  // Campana: solo el superadmin con 2FA ve el aviso, y se puede marcar como leído
  const first = (await bell('root-token')).find((item) => item.category_key === 'platform_signup');
  assert.ok(first);
  assert.match(first.title, /Nuevo registro: Colmado Nuevo/);
  assert.equal(first.link, '/plataforma/clientes');
  assert.equal((await bell('root-no-mfa')).some((item) => item.category_key === 'platform_signup'), false);
  const customerToken = 'cliente-token';
  const customerUser = get("SELECT id FROM users WHERE email='ana@nuevo.test'").id;
  insert('sessions', { token: hashToken(customerToken), token_hash: hashToken(customerToken), user_id: customerUser });
  assert.equal((await bell(customerToken)).some((item) => item.category_key === 'platform_signup'), false);

  await request('POST', '/notifications/read', 'root-token', { id: first.id });
  const afterRead = (await bell('root-token')).find((item) => item.id === first.id);
  assert.equal(afterRead?.read, true);

  // Un segundo registro cambia el identificador: vuelve a aparecer como no leído
  await request('POST', '/auth/register', '', {
    name: 'Luis Gómez', email: 'luis@nuevo.test', password: 'clave-segura-123', company_name: 'Taller Dos', accept_terms: true,
  });
  await flush();
  const second = (await bell('root-token')).find((item) => item.category_key === 'platform_signup');
  assert.notEqual(second.id, first.id);
  assert.equal(second.read, false);
  assert.match(second.title, /2 registros nuevos esta semana/);

  // Se puede desactivar el aviso por correo
  process.env.PLATFORM_SIGNUP_ALERTS = '0';
  const before = mail.length;
  await request('POST', '/auth/register', '', {
    name: 'Eva Ruiz', email: 'eva@nuevo.test', password: 'clave-segura-123', company_name: 'Tienda Tres', accept_terms: true,
  });
  await flush();
  assert.equal(mail.slice(before).some((message) => message.to === 'alerts-root@test.invalid'), false);
  delete process.env.PLATFORM_SIGNUP_ALERTS;

  // Un fallo del correo no rompe el registro
  setPlatformMailTransportForTests(async () => { throw new Error('smtp caído'); });
  const resilient = await request('POST', '/auth/register', '', {
    name: 'Rosa Díaz', email: 'rosa@nuevo.test', password: 'clave-segura-123', company_name: 'Cafetería Cuatro', accept_terms: true,
  });
  assert.equal(resilient.status, 201);
  assert.ok(run && get("SELECT id FROM companies WHERE name='Cafetería Cuatro'"));
});
