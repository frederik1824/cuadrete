import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-team-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
const { app } = await import('../src/index.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');
const { all, get, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const sent = [];
setPlatformMailTransportForTests(async (_settings, message) => sent.push(message));

function request(method, url, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      getHeader(name) { return this.headers[name]; },
      removeHeader(name) { delete this.headers[name]; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
      write() {},
      end(chunk) { resolve({ status: this.statusCode, headers: this.headers, data: JSON.parse(String(chunk || '{}')) }); },
    });
    app.handle(req, res, reject);
  });
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(name, data) {
  const type = Buffer.from(name);
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([length, type, data, checksum]);
}

function tinyPng() {
  const signature = Buffer.from('89504e470d0a1a0a', 'hex');
  const header = Buffer.alloc(13); header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  const png = Buffer.concat([signature, pngChunk('IHDR', header), pngChunk('IDAT', Buffer.from([0])), pngChunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

function tinyJpeg() {
  return `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 1, 0, 1, 3, 1, 17, 0, 2, 17, 0, 3, 17, 0, 0xff, 0xd9]).toString('base64')}`;
}

function tinyWebp() {
  const bytes = Buffer.alloc(30);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(22, 4); bytes.write('WEBP', 8);
  bytes.write('VP8X', 12); bytes.writeUInt32LE(10, 16);
  return `data:image/webp;base64,${bytes.toString('base64')}`;
}

async function register(label) {
  const result = await request('POST', '/auth/register', {
    name: `Admin ${label}`,
    email: `team-${label}@example.test`,
    password: 'Strong-password-22',
    company_name: `Empresa ${label}`,
    accept_terms: true,
  });
  assert.equal(result.status, 201);
  return result.data;
}

test('invita, acepta una sola vez, limita perfiles por empresa y permite cambio seguro de contraseña', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const admin = await register('a');
  const created = await request('POST', '/users', { name: 'Invitado Uno', email: 'invite-one@example.test' }, admin.token);
  assert.equal(created.status, 201);
  assert.equal(created.data.active, 0);
  assert.ok(created.data.invite_url);
  assert.equal((await request('GET', '/users', undefined, admin.token)).data.some((user) => user.invite_url || user.token_hash), false);
  const rawToken = new URL(created.data.invite_url).searchParams.get('token');
  const stored = get('SELECT token_hash FROM user_invitations WHERE user_id=?', created.data.id);
  assert.equal(stored.token_hash, hashToken(rawToken));
  assert.notEqual(stored.token_hash, rawToken);

  const weak = await request('POST', '/auth/accept-invitation', { token: rawToken, password: 'short' });
  assert.equal(weak.status, 400);
  const accepted = await request('POST', '/auth/accept-invitation', { token: rawToken, password: 'Invite-strong-22' });
  assert.equal(accepted.status, 200);
  assert.equal((await request('POST', '/auth/accept-invitation', { token: rawToken, password: 'Again-strong-22' })).status, 400);

  const invitedLogin = await request('POST', '/auth/login', { email: 'invite-one@example.test', password: 'Invite-strong-22' });
  assert.equal(invitedLogin.status, 200);
  assert.equal((await request('GET', '/users', undefined, invitedLogin.data.token)).status, 200);
  assert.equal((await request('POST', '/users', { name: 'No Admin', email: 'no-admin@example.test' }, invitedLogin.data.token)).status, 403);

  const secondSession = await request('POST', '/auth/login', { email: 'invite-one@example.test', password: 'Invite-strong-22' });
  assert.equal(secondSession.status, 200);
  const changed = await request('POST', '/auth/change-password', { current_password: 'Invite-strong-22', new_password: 'Invite-new-password-44' }, invitedLogin.data.token);
  assert.equal(changed.status, 200);
  assert.equal((await request('GET', '/auth/me', undefined, invitedLogin.data.token)).status, 200);
  assert.equal((await request('GET', '/auth/me', undefined, secondSession.data.token)).status, 401);
  assert.equal((await request('POST', '/auth/change-password', { current_password: 'wrong', new_password: 'Another-password-55' }, invitedLogin.data.token)).status, 401);
});

test('invitation rechaza vencimiento, correo duplicado, empresa ajena y desactivación cierra sesiones', async () => {
  const adminA = await register('b');
  const adminB = await register('c');
  const invited = await request('POST', '/users', { name: 'Persona B', email: 'person-b@example.test' }, adminA.token);
  const rawToken = new URL(invited.data.invite_url).searchParams.get('token');
  run("UPDATE user_invitations SET expires_at=datetime('now','-1 minute') WHERE token_hash=?", hashToken(rawToken));
  assert.equal((await request('POST', '/auth/accept-invitation', { token: rawToken, password: 'Invite-good-22' })).status, 400);

  assert.equal((await request('POST', '/users', { name: 'Duplicado', email: 'person-b@example.test' }, adminB.token)).status, 409);
  assert.equal((await request('GET', '/users', undefined, adminB.token)).data.some((user) => user.id === invited.data.id), false);
  assert.equal((await request('PUT', `/users/${invited.data.id}`, { active: 0 }, adminB.token)).status, 404);

  const ownAdmin = await request('PUT', `/users/${adminA.user.id}`, { active: 0 }, adminA.token);
  assert.equal(ownAdmin.status, 400);
  const accepted = await request('POST', '/auth/accept-invitation', { token: rawToken, password: 'Invite-good-22' });
  assert.equal(accepted.status, 400);
  const { data: newInvite } = await request('POST', '/users', { name: 'Persona C', email: 'person-c@example.test' }, adminA.token);
  const newToken = new URL(newInvite.invite_url).searchParams.get('token');
  await request('POST', '/auth/accept-invitation', { token: newToken, password: 'Invite-good-22' });
  const member = await request('POST', '/auth/login', { email: 'person-c@example.test', password: 'Invite-good-22' });
  assert.equal((await request('PUT', `/users/${newInvite.id}`, { active: 0 }, adminA.token)).status, 200);
  assert.equal((await request('GET', '/auth/me', undefined, member.data.token)).status, 401);
});

test('el restablecimiento administrativo es de un solo uso y los logos solo se devuelven en sesión', async () => {
  const admin = await register('d');
  const created = await request('POST', '/users', { name: 'Usuario Logo', email: 'logo-user@example.test', password: 'Manual-good-22' }, admin.token);
  assert.equal(created.status, 201);
  const targetLogin = await request('POST', '/auth/login', { email: 'logo-user@example.test', password: 'Manual-good-22' });
  assert.equal(targetLogin.status, 200);

  const reset = await request('POST', `/users/${created.data.id}/reset-password`, {}, admin.token);
  assert.equal(reset.status, 200);
  assert.equal((await request('GET', '/auth/me', undefined, targetLogin.data.token)).status, 401);
  const resetRow = get('SELECT token_hash FROM password_resets WHERE user_id=? ORDER BY id DESC LIMIT 1', created.data.id);
  const resetToken = sent.at(-1).text.match(/token=([^\s]+)/)[1];
  const clearToken = decodeURIComponent(resetToken);
  assert.equal(resetRow.token_hash, hashToken(clearToken));
  assert.equal((await request('POST', '/auth/reset-password', { token: clearToken, password: 'Reset-new-password-44' })).status, 200);
  assert.equal((await request('POST', '/auth/reset-password', { token: clearToken, password: 'Reset-again-password-55' })).status, 400);

  const png = tinyPng();
  assert.equal((await request('PUT', '/company/logo', { logo: png, pdf_logo: png }, admin.token)).status, 200);
  assert.equal((await request('PUT', '/company/logo', { logo: tinyJpeg(), pdf_logo: tinyJpeg() }, admin.token)).status, 200);
  assert.equal((await request('PUT', '/company/logo', { logo: tinyWebp(), pdf_logo: png }, admin.token)).status, 200);
  assert.equal((await request('PUT', '/company/logo', { logo: 'data:image/svg+xml;base64,PHN2Zz4=' }, admin.token)).status, 400);
  assert.equal((await request('PUT', '/company/logo', { logo: 'data:image/png;base64,not-base64!' }, admin.token)).status, 400);
  assert.equal((await request('PUT', '/company/logo', { logo: `data:image/png;base64,${'A'.repeat(300000)}` }, admin.token)).status, 400);
  assert.equal((await request('PUT', '/company/logo', { logo: `${png.slice(0, -4)}AAAA` }, admin.token)).status, 400);
  await request('PUT', '/company/logo', { logo: png }, admin.token);
  const me = await request('GET', '/auth/me', undefined, admin.token);
  assert.equal(me.data.company.logo, png);
  assert.equal(me.data.company.logo_pdf, undefined);
  assert.equal((await request('GET', '/company', undefined, admin.token)).data.logo, undefined);
  assert.equal((await request('GET', '/print-settings', undefined, admin.token)).data.logo, undefined);
  assert.equal((await request('GET', '/users', undefined, admin.token)).data[0].password_hash, undefined);
  assert.ok(all('SELECT id FROM company_events WHERE company_id=?', admin.user.company_id).length > 0);
});

test('el inicio de sesión y /auth/me nunca devuelven el certificado de firma ni su clave', async () => {
  const mail = `cert-${Date.now()}@team.test`;
  const created = await request('POST', '/auth/register', { name: 'Dueño Cert', email: mail, password: 'Clave-segura-123', company_name: 'Empresa Cert', accept_terms: true });
  assert.equal(created.status, 201);
  run('UPDATE companies SET ecf_settings=? WHERE id=?', JSON.stringify({ cert_p12: 'CERTIFICADO-SECRETO-XYZ', cert_password: 'CLAVE-DEL-CERTIFICADO' }), created.data.company.id);
  const login = await request('POST', '/auth/login', { email: mail, password: 'Clave-segura-123' });
  const me = await request('GET', '/auth/me', undefined, created.data.token);
  for (const body of [created.data, login.data, me.data]) {
    const text = JSON.stringify(body);
    assert.ok(!text.includes('CERTIFICADO-SECRETO-XYZ') && !text.includes('CLAVE-DEL-CERTIFICADO'));
    assert.ok(!('ecf_settings' in body.company) && !('ecf_wizard' in body.company));
  }
});
