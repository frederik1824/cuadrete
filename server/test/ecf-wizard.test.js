import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import forge from 'node-forge';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-ecf-wizard-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { app } = await import('../src/index.js');
const { get, run } = await import('../src/db.js');

async function request(url, method = 'GET', body, token) {
  return await new Promise((resolve, reject) => {
    const bytes = body == null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body));
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; },
      removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {},
      end(chunk) { const raw = chunk ?? ''; let data; try { data = JSON.parse(String(raw)); } catch { data = Buffer.isBuffer(raw) ? raw : String(raw); } resolve({ status: this.statusCode, data, headers: this.headers }); },
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

function selfSignedP12(password) {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 365 * 864e5);
  const attrs = [{ name: 'commonName', value: 'Wizard Test' }];
  cert.setSubject(attrs); cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: '3des' });
  return forge.util.encode64(forge.asn1.toDer(asn1).getBytes());
}

test('asistente de habilitación e-CF: recorre los 13 sub-pasos y activa la facturación electrónica', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const reg = await request('/auth/register', 'POST', { name: 'Wizard', email: 'wizard@test.local', password: 'Strong-secret-123', company_name: 'Wizard SRL', accept_terms: true });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const { token, user } = reg.data;
  run('UPDATE companies SET rnc=? WHERE id=?', '131000002', user.company_id);

  let r = await request('/ecf/wizard', 'GET', null, token);
  assert.equal(r.status, 200);
  assert.equal(r.data.state.current, 'postulation-creation');
  assert.equal(r.data.substeps.length, 13);
  assert.equal(r.data.provider.rnc, '131000002');
  assert.match(r.data.urls.reception, /\/api\/public\/ecf\/131000002$/);

  const next = (body) => request('/ecf/wizard/continue', 'POST', body, token);
  assert.equal((await next({})).data.state.current, 'postulation-sign-and-send');

  // Firmar sin certificado o continuar sin firmar falla
  r = await request('/ecf/wizard/sign', 'POST', { kind: 'postulation', xml: '<Postulacion><RNC>131000002</RNC></Postulacion>' }, token);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /certificado/);
  r = await next({ confirmed: true });
  assert.equal(r.status, 400);

  assert.equal((await request('/ecf/settings', 'PUT', { cert_p12: selfSignedP12('clave'), cert_password: 'clave' }, token)).status, 200);
  r = await request('/ecf/wizard/sign', 'POST', { kind: 'postulation', xml: '<Postulacion><RNC>131000002</RNC></Postulacion>' }, token);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.xml, /<SignatureValue>/);
  assert.equal((await next({})).status, 400, 'exige confirmar el envío a la DGII');
  assert.equal((await next({ confirmed: true })).data.state.current, 'postulation-validation');
  assert.equal((await next({ confirmed: true })).data.state.current, 'test-data-creation');

  assert.equal((await next({ data: { name: '', price: 100, tax: 'itbis18', type: 'product' } })).status, 400);
  r = await next({ data: { name: 'Servicio de consultoría', price: 1000, tax: 'itbis18', type: 'service' } });
  assert.equal(r.data.state.current, 'ecf-simulation-tests-send');

  r = await request('/ecf/wizard/simulation/E32/xml', 'GET', null, token);
  assert.equal(r.status, 200);
  const xml = String(r.data);
  assert.match(xml, /<eNCF>E320000000001<\/eNCF>/);
  const total = Number(xml.match(/<MontoTotal>([\d.]+)<\/MontoTotal>/)[1]);
  assert.ok(total >= 250000, `E32 grande debe superar RD$250mil (${total})`);
  assert.match(xml, /<SignatureValue>/);
  r = await request('/ecf/wizard/simulation/E32-FC/pdf', 'GET', null, token);
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/pdf');

  assert.equal((await next({ confirmed: true })).data.state.current, 'consumption-invoice-send');
  // Reiniciar pruebas vuelve a los datos de prueba
  assert.equal((await request('/ecf/wizard/reset-simulation', 'POST', {}, token)).data.state.current, 'test-data-creation');
  await next({ data: { name: 'Servicio de consultoría', price: 1000, tax: 'itbis18', type: 'service' } });
  await next({ confirmed: true });
  assert.equal((await next({ confirmed: true })).data.state.current, 'printed-representations-send');
  assert.equal((await next({})).data.state.current, 'printed-representations-validation');
  assert.equal((await next({ confirmed: true })).data.state.current, 'production-services-urls');
  assert.equal((await next({})).data.state.current, 'sworn-declaration-creation');
  assert.equal((await next({})).data.state.current, 'sworn-declaration-sign-and-send');
  assert.equal((await next({ confirmed: true })).status, 400, 'exige firmar la declaración jurada');
  await request('/ecf/wizard/sign', 'POST', { kind: 'affidavit', xml: '<DeclaracionJurada/>' }, token);
  assert.equal((await next({ confirmed: true })).data.state.current, 'roles-assignment');
  assert.equal((await next({ confirmed: true })).data.state.current, 'ncf-creation');

  assert.equal((await request('/ecf/wizard/finish', 'POST', {}, token)).status, 400, 'requiere al menos un NCF');
  const e31 = get(`SELECT id FROM number_templates WHERE company_id=? AND prefix='E31'`, user.company_id);
  r = await request('/ecf/wizard/ncf', 'POST', { template_id: e31.id, initial_number: 51, due_date: '2027-12-31' }, token);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await request('/ecf/wizard/finish', 'POST', {}, token);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.state.finished_at);

  const tpl = get('SELECT next_number, valid_until, active FROM number_templates WHERE id=?', e31.id);
  assert.deepEqual({ ...tpl }, { next_number: 51, valid_until: '2027-12-31', active: 1 });
  const settings = JSON.parse(get('SELECT ecf_settings FROM companies WHERE id=?', user.company_id).ecf_settings);
  assert.equal(settings.enabled, true);
  assert.equal(settings.environment, 'ecf');
});
