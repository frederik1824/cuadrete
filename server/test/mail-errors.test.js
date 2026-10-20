import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'mail-errors-'));
process.env.DB_PATH = path.join(dir, 'db.sqlite');
process.env.PLATFORM_ADMIN_EMAILS = 'mail-root@test.invalid';
const { app } = await import('../src/index.js');
const { insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { classifyMailError, MailDeliveryError, sendPlatformMail, setPlatformMailTransportForTests } = await import('../src/mailer.js');

function post(url, token) {
  return new Promise((resolve) => {
    const req = Readable.from([]);
    Object.assign(req, { method: 'POST', url: `/api${url}`, headers: { authorization: `Bearer ${token}` },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(n, v) { this.headers[n] = v; }, getHeader(n) { return this.headers[n]; },
      removeHeader(n) { delete this.headers[n]; }, writeHead(s) { this.statusCode = s; }, write() {},
      end(chunk) { let data; try { data = JSON.parse(String(chunk)); } catch { data = String(chunk); } resolve({ status: this.statusCode, data }); },
    });
    app.handle(req, res, (error) => resolve({ status: error?.status || 500, data: { error: error?.message } }));
  });
}

test('clasifica los fallos de correo con un motivo accionable y sin credenciales', () => {
  const cases = [
    [{ code: 'EAUTH', responseCode: 535, response: '535 Invalid login' }, /usuario o la clave/],
    [{ code: 'ETIMEDOUT', message: 'Connection timeout' }, /conectar con el servidor de correo/],
    [{ code: 'ECONNREFUSED' }, /PLATFORM_SMTP_HOST/],
    [{ code: 'ESOCKET', message: 'wrong version number' }, /conectar|TLS/],
    [{ code: 'EENVELOPE', responseCode: 550, response: '550 The cuadrate.cloud domain is not verified' }, /dominio de PLATFORM_SMTP_FROM/],
    [{ message: 'algo raro' }, /logs del servidor/],
  ];
  for (const [input, expected] of cases) {
    const result = classifyMailError(input);
    assert.ok(result instanceof MailDeliveryError);
    assert.equal(result.status, 502);
    assert.match(result.hint, expected);
    assert.doesNotMatch(result.adminMessage, /re_[A-Za-z0-9]|password|pass=/i);
  }
  assert.match(classifyMailError({ code: 'EENVELOPE', responseCode: 550, response: '550 domain is not verified' }).adminMessage,
    /Respuesta del servidor: 550 domain is not verified/);
});

test('el correo de prueba de plataforma muestra el motivo real en lugar de «Error interno»', async (t) => {
  t.after(() => { setPlatformMailTransportForTests(null); rmSync(dir, { recursive: true, force: true }); });
  const company = insert('companies', { name: 'Plataforma' });
  const user = insert('users', { company_id: company, name: 'Root', email: 'mail-root@test.invalid', password_hash: 'x', role: 'admin' });
  insert('sessions', { token: hashToken('mail-token'), token_hash: hashToken('mail-token'), user_id: user,
    mfa_verified_at: new Date().toISOString() });

  setPlatformMailTransportForTests(async () => {
    throw Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535, response: '535 API key is invalid' });
  });
  const failed = await post('/platform/mail/test', 'mail-token');
  assert.equal(failed.status, 502);
  assert.match(failed.data.error, /usuario o la clave/);
  assert.match(failed.data.error, /API key is invalid/);
  assert.doesNotMatch(failed.data.error, /Error interno/);

  // Un fallo no consume la espera: tras corregir la configuración se puede reintentar de inmediato
  const sent = [];
  setPlatformMailTransportForTests(async (_settings, message) => { sent.push(message); return {}; });
  const ok = await post('/platform/mail/test', 'mail-token');
  assert.equal(ok.status, 200, 'antes fallaba siempre con «Error interno» por un limitador sin importar');
  assert.match(ok.data.message, /mail-root@test\.invalid/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'mail-root@test.invalid');

  // Tras un envío correcto, el siguiente dentro del minuto se bloquea con un mensaje claro
  const again = await post('/platform/mail/test', 'mail-token');
  assert.equal(again.status, 429);
  assert.match(again.data.error, /Espera un minuto/);

  // Los demás correos siguen funcionando
  await sendPlatformMail({ to: 'a@b.test', subject: 'Hola', text: 'Texto' });
  assert.equal(sent.length, 2);
});

test('el logotipo viaja dentro del correo como adjunto en línea (no depende de imágenes remotas)', async (t) => {
  t.after(() => setPlatformMailTransportForTests(null));
  const { LOGO_CID } = await import('../src/email-template.js');
  const sent = [];
  setPlatformMailTransportForTests(async (_settings, message) => { sent.push(message); return {}; });
  await sendPlatformMail({ to: 'a@b.test', subject: 'Con plantilla', template: { title: 'Hola', paragraphs: ['Texto'] } });
  await sendPlatformMail({ to: 'a@b.test', subject: 'Texto plano', text: 'Solo texto' });
  assert.equal(sent.length, 2);
  for (const message of sent) {
    assert.match(message.html, new RegExp(`<img src="cid:${LOGO_CID.replace(/[.@]/g, '\\$&')}"`));
    assert.doesNotMatch(message.html, /icon-192|\/brand\//, 'sin URL remota del logotipo');
    const [logo] = message.attachments;
    assert.equal(logo.cid, LOGO_CID);
    assert.equal(logo.contentDisposition, 'inline');
    assert.equal(logo.content.subarray(1, 4).toString(), 'PNG');
    assert.ok(logo.content.length < 20_000, 'el logotipo pesa poco');
  }
});
