import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'odoo-lookup-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.RNC_REGISTRY_PATH = path.join(dir, 'registry.db');
const secret = 'fake-odoo-key-never-expose';
const street = 'Calle privada de prueba';
const record = { street, street2: 'Edificio 2', city: 'Santo Domingo Este', state_id: [1, 'Santo Domingo (DO)'], zip: false, country_id: [62, 'República Dominicana'], phone: '809-555-0101', mobile: 'secret-mobile', email: 'secret-email', comment: 'private-comment' };
const expected = { address: `${street}, Edificio 2`, city: 'Santo Domingo Este', state: 'Santo Domingo', phone: '809-555-0101' };
let requests = [], behavior = () => [record], delay = 0;
const simulator = http.createServer(async (req, res) => {
  assert.equal(req.url, '/jsonrpc'); assert.equal(req.method, 'POST');
  let body = ''; for await (const chunk of req) body += chunk;
  const rpc = JSON.parse(body); requests.push(rpc);
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  const value = rpc.params.method === 'authenticate' ? 42 : behavior(rpc);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, ...(value?.error ? value : { result: value }) }));
});
await new Promise((resolve) => simulator.listen(0, '127.0.0.1', resolve));
const configure = () => Object.assign(process.env, { ODOO_URL: `http://127.0.0.1:${simulator.address().port}`, ODOO_DB: 'test', ODOO_USER: 'readonly', ODOO_API_KEY: secret });
let serial = 0;
const fresh = () => import(`../src/odoo-lookup.js?test=${++serial}`);
configure();
const { app } = await import('../src/index.js');
const { db } = await import('../src/db.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');
setPlatformMailTransportForTests(async () => {});
function request(url, token, body) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method: body ? 'POST' : 'GET', url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (error) => error && reject(error));
  });
}

test('Odoo simulado: dirección de empresas, aislamiento y resiliencia', async (t) => {
  t.after(() => { simulator.closeAllConnections(); simulator.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  const logs = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) t.mock.method(console, method, (...args) => logs.push(args));
  const reset = () => { requests = []; behavior = () => [record]; delay = 0; configure(); };
  await t.test('cada variable ausente apaga la integración sin peticiones', async () => {
    for (const variable of ['ODOO_URL', 'ODOO_DB', 'ODOO_USER', 'ODOO_API_KEY']) {
      reset(); delete process.env[variable]; const lookup = await fresh();
      assert.equal(lookup.odooStatus().enabled, false);
      assert.equal(await lookup.lookupOdooAddress('131793916'), null);
      assert.equal(requests.length, 0);
    }
  });
  await t.test('lista blanca, variantes, filtros, autenticación y caché', async () => {
    reset(); const lookup = await fresh();
    assert.deepEqual(await lookup.lookupOdooAddress('131793916'), expected);
    assert.deepEqual(await lookup.lookupOdooAddress('131793916'), expected);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0].params, { service: 'common', method: 'authenticate', args: ['test', 'readonly', secret, {}] });
    assert.deepEqual(requests[1].params.args, ['test', 42, secret, 'res.partner', 'search_read',
      [[['vat', 'in', ['131793916', '1-31-79391-6', 'DO131793916']], ['is_company', '=', true], ['active', '=', true]]],
      { fields: ['street', 'street2', 'city', 'state_id', 'zip', 'country_id', 'phone'], limit: 3 }]);
    assert.ok(lookup.odooStatus().last_ok_at);
    assert.equal(await lookup.lookupOdooAddress('40212345678'), null);
    assert.equal(requests.length, 2);
  });
  await t.test('país, ambigüedad y dirección vacía', async () => {
    for (const rows of [[{ ...record, country_id: [1, 'United States'] }], [record, { ...record, street: 'Otra calle' }], [{ ...record, street: false, city: false }]]) {
      reset(); behavior = () => rows;
      assert.equal(await (await fresh()).lookupOdooAddress('131793916'), null);
    }
    reset(); behavior = () => [record, { ...record, phone: '809-555-0202' }];
    assert.deepEqual(await (await fresh()).lookupOdooAddress('131793916'), { ...expected, phone: '' }, 'teléfonos distintos: dirección sí, teléfono no');
    for (const [raw, clean] of [['809-555-0101 ext<script>', '809-555-0101 ext'.replace(/[^0-9+()\-. ]/g, '').trim()], ['123', ''], [false, '']]) {
      reset(); behavior = () => [{ ...record, phone: raw }];
      assert.equal((await (await fresh()).lookupOdooAddress('131793916')).phone, clean);
    }
    reset(); behavior = () => [{ ...record, phone: 42 }];
    assert.equal(await (await fresh()).lookupOdooAddress('131793916'), null, 'teléfono con tipo inesperado = respuesta rechazada');
    for (const country_id of [false, [62, 'DO'], [61, 'Dominican Republic']]) {
      reset(); behavior = () => [{ ...record, country_id }, { ...record, country_id }];
      assert.deepEqual(await (await fresh()).lookupOdooAddress('131793916'), expected);
    }
  });
  await t.test('límites de longitud y caché negativa', async () => {
    reset(); behavior = () => [{ ...record, street: 'a'.repeat(300), city: 'b'.repeat(100), state_id: [1, `${'c'.repeat(100)} (DO)`] }];
    const result = await (await fresh()).lookupOdooAddress('131793916');
    assert.equal(result.address.length, 200); assert.equal(result.city.length, 80); assert.equal(result.state.length, 80);
    reset(); behavior = () => []; const lookup = await fresh();
    assert.equal(await lookup.lookupOdooAddress('131793916'), null);
    assert.equal(await lookup.lookupOdooAddress('131793916'), null);
    assert.equal(requests.length, 2);
  });
  await t.test('forma inesperada y más de 64 KB cuentan como fallos', async () => {
    for (const result of [{ unexpected: true }, [{ street: 1 }], [{ ...record, comment: 'x'.repeat(65536) }]]) {
      reset(); behavior = () => result; const lookup = await fresh();
      assert.equal(await lookup.lookupOdooAddress('131793916'), null);
      assert.equal(lookup.odooStatus().failures, 1);
    }
  });
  await t.test('error de acceso reautentica una vez', async () => {
    reset(); let calls = 0;
    behavior = () => ++calls === 1 ? { error: { data: { name: 'odoo.exceptions.AccessDenied' } } } : [record];
    assert.deepEqual(await (await fresh()).lookupOdooAddress('131793916'), expected);
    assert.equal(requests.filter((r) => r.params.method === 'authenticate').length, 2);
  });
  await t.test('cinco fallos abren el disyuntor; sexto no consulta', async () => {
    reset(); behavior = () => ({ error: { message: `${secret} ${street}` } }); const lookup = await fresh();
    for (let n = 0; n < 5; n++) assert.equal(await lookup.lookupOdooAddress('131793916'), null);
    const count = requests.length;
    assert.equal(await lookup.lookupOdooAddress('131793916'), null);
    assert.equal(requests.length, count); assert.equal(lookup.odooStatus().breaker_open, true);
    assert.equal(lookup.odooStatus().failures, 5);
    assert.ok(lookup.odooStatus().last_error_at);
  });
  reset();
  const registered = await request('/auth/register', null, { name: 'Admin', email: 'odoo@test.local', password: 'Strong-secret-123', company_name: 'Odoo test', accept_terms: true, demo: false });
  assert.equal(registered.status, 201); const token = registered.data.token;
  await t.test('cédula autenticada, búsqueda pública, inválido y sin sesión no consultan Odoo', async () => {
    assert.equal((await request('/dgii/rnc/40212345678', token)).status, 200);
    assert.equal((await request('/public/rnc/131793916')).status, 200);
    assert.equal((await request('/dgii/rnc/131793917', token)).status, 400);
    assert.equal((await request('/dgii/rnc/131793916')).status, 401);
    assert.equal(requests.length, 0);
  });
  await t.test('timeout responde sin enrichment en menos de cuatro segundos', async () => {
    delay = 3200;
    const start = performance.now(); const result = await request('/dgii/rnc/131793916', token);
    assert.ok(performance.now() - start < 4000);
    assert.equal(result.status, 200); assert.equal(result.data.enrichment, undefined);
    delay = 0;
  });
  await t.test('consulta 61 por empresa no enriquece ni falla', async () => {
    // The timed-out lookup above already consumed the first quota slot.
    for (let n = 2; n <= 60; n++) {
      const result = await request('/dgii/rnc/131793916', token);
      assert.equal(result.status, 200); assert.deepEqual(result.data.enrichment, { source: 'odoo', ...expected });
      assert.ok(!JSON.stringify(result).includes(secret));
    }
    const count = requests.length;
    const result = await request('/dgii/rnc/131793916', token);
    assert.equal(result.status, 200); assert.equal(result.data.enrichment, undefined);
    assert.equal(requests.length, count);
    const second = await request('/auth/register', null, { name: 'Other', email: 'odoo2@test.local', password: 'Strong-secret-123', company_name: 'Other', accept_terms: true, demo: false });
    assert.equal(second.status, 201);
    assert.deepEqual((await request('/dgii/rnc/131793916', second.data.token)).data.enrichment, { source: 'odoo', ...expected });
  });
  await t.test('logs y estado no revelan clave, RNC ni dirección', async () => {
    const output = JSON.stringify(logs);
    for (const value of [secret, street, '131793916', '809-555-0101', 'secret-mobile', 'secret-email']) assert.ok(!output.includes(value));
    assert.ok(!JSON.stringify((await fresh()).odooStatus()).includes(secret));
  });
});
