import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
const dir = mkdtempSync(path.join(tmpdir(), 'devs-dgii-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { isValidCedula, isValidRnc, validateIdentification } = await import('../src/dgii.js');
const { app } = await import('../src/index.js');
let token;

async function request(url, method = 'GET', body, auth = token) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('valida RNC y cédula dominicanos y consulta datos locales', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(isValidRnc('131-793916'), true);
  assert.equal(isValidRnc('101010101'), true);
  assert.equal(isValidRnc('131793917'), false);
  assert.equal(isValidRnc('12345678'), false);
  assert.equal(isValidCedula('40212345678'), true);
  assert.equal(isValidCedula('40212345679'), false);
  assert.equal(validateIdentification('P-123456', 'Pasaporte').valid, true);

  const registered = await request('/auth/register', 'POST', { name: 'Admin', email: 'dgii@test.local', password: 'Strong-secret-123', company_name: 'DGII test', accept_terms: true, demo: false });
  assert.equal(registered.status, 201, JSON.stringify(registered.data)); token = registered.data.token;
  const created = await request('/contacts', 'POST', { name: 'Contribuyente de prueba', id_type: 'RNC', identification: '131793916' });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  let lookup = await request('/dgii/rnc/131-793916');
  assert.equal(lookup.status, 200); assert.equal(lookup.data.rnc, '131793916');
  assert.equal(lookup.data.name, 'Contribuyente de prueba'); assert.equal(lookup.data.status, 'ACTIVO');
  const unknown = await request('/dgii/rnc/101010101');
  assert.equal(unknown.status, 200); assert.equal(unknown.data.status, 'NO_ENCONTRADO');
  lookup = await request('/dgii/rnc/131793917');
  assert.equal(lookup.status, 400); assert.match(lookup.data.error, /no es válido según el algoritmo/);
  const invalidContact = await request('/contacts', 'POST', { name: 'Inválido', id_type: 'RNC', identification: '131793917' });
  assert.equal(invalidContact.status, 400);
});
