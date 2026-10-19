import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-permissions-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { app } = await import('../src/index.js');
const { all, get, insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
async function request(url, method='GET', body, token) {
  return await new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k,v) { this.headers[k]=v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s,h) { this.statusCode=s; Object.assign(this.headers,h||{}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk||'{}')) }); } catch (e) { reject(e); } } });
    app.handle(req, res, (e) => e && reject(e));
  });
}
test('perfiles aplican permisos, migran roles y protegen perfiles y administrador', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await request('/auth/register', 'POST', { name: 'Admin', email: 'admin@perm.test', password: 'Strong-secret-123', company_name: 'Permisos', accept_terms: true });
  assert.equal(registered.status, 201);
  const token = registered.data.token;
  const cid = registered.data.user.company_id;
  const profiles = all('SELECT * FROM role_profiles WHERE company_id=?', cid);
  const profile = (name) => profiles.find((p) => p.name === name);
  assert.ok(profile('Cajero'));
  assert.ok(profile('Usuario (acceso completo)'));
  const addUser = (name, role) => insert('users', { company_id: cid, name, email: `${name}@perm.test`, password_hash: 'x', role });
  const cashierId = addUser('Cashier', 'cashier');
  const userId = addUser('Legacy', 'user');
  const adminId = addUser('OtherAdmin', 'admin');
  const { run } = await import('../src/db.js');
  run("UPDATE plans SET max_users=100 WHERE code='free'");
  // Simula arranque/migración de una empresa preexistente.
  const { ensureDefaults } = await import('../src/db.js');
  ensureDefaults(cid);
  assert.equal(get('SELECT profile_id FROM users WHERE id=?', cashierId).profile_id, profile('Cajero').id);
  assert.equal(get('SELECT profile_id FROM users WHERE id=?', userId).profile_id, profile('Usuario (acceso completo)').id);
  const createProfile = await request('/profiles', 'POST', { name: 'Temporal', permissions: { sales: 'read' } }, token);
  assert.equal(createProfile.status, 201);
  const assigned = await request(`/users/${userId}`, 'PUT', { profile_id: profile('Vendedor').id }, token);
  assert.equal(assigned.status, 200);
  const userToken = 'seller-token';
  insert('sessions', { token: userToken, token_hash: hashToken(userToken), user_id: userId });
  assert.equal((await request('/sales/invoice', 'GET', null, userToken)).status, 200);
  const contactId = insert('contacts', { company_id: cid, name: 'Cliente venta', is_client: 1 });
  const invoice = await request('/sales/invoice', 'POST', { contact_id: contactId, lines: [{ description: 'Servicio', quantity: 1, price: 100 }] }, userToken);
  assert.equal(invoice.status, 201, JSON.stringify(invoice.data));
  assert.equal((await request(`/sales/invoice/${invoice.data.id}`, 'GET', null, userToken)).status, 200);
  assert.equal((await request('/accounting/accounts', 'GET', null, userToken)).status, 403);
  assert.equal((await request('/users', 'GET', null, userToken)).status, 403);
  assert.equal((await request('/route-not-listed', 'GET', null, userToken)).status, 403);
  const counter = await request('/users', 'POST', { name: 'Counter', email: 'counter@perm.test', password: 'Strong-secret-123', profile_id: profile('Contador').id }, token);
  insert('sessions', { token: 'counter-token', token_hash: hashToken('counter-token'), user_id: counter.data.id });
  assert.equal((await request('/sales/invoice', 'GET', null, 'counter-token')).status, 200);
  assert.equal((await request('/sales/invoice', 'POST', {}, 'counter-token')).status, 403);
  const readOnly = await request('/users', 'POST', { name: 'Reader', email: 'reader@perm.test', password: 'Strong-secret-123', profile_id: profile('Solo lectura').id }, token);
  insert('sessions', { token: 'reader-token', token_hash: hashToken('reader-token'), user_id: readOnly.data.id });
  const fullUser = await request('/users', 'POST', { name: 'Full', email: 'full@perm.test', password: 'Strong-secret-123', profile_id: profile('Usuario (acceso completo)').id }, token);
  insert('sessions', { token: 'full-token', token_hash: hashToken('full-token'), user_id: fullUser.data.id });
  const cashierUser = await request('/users', 'POST', { name: 'Cashier Matrix', email: 'cashier@perm.test', password: 'Strong-secret-123', profile_id: profile('Cajero').id }, token);
  insert('sessions', { token: 'cashier-token', token_hash: hashToken('cashier-token'), user_id: cashierUser.data.id });
  assert.equal((await request('/sales/invoice', 'POST', {}, 'reader-token')).status, 403);
  const assignedCustom = await request('/users', 'POST', { name: 'Custom User', email: 'custom@perm.test', password: 'Strong-secret-123', profile_id: createProfile.data.id }, token);
  assert.equal(assignedCustom.status, 201);
  const deleteInUse = await request(`/profiles/${createProfile.data.id}`, 'DELETE', null, token);
  assert.equal(deleteInUse.status, 409);
  assert.equal((await request(`/users/${registered.data.user.id}`, 'PUT', { role: 'user' }, token)).status, 400);
  // La cuenta admin original no se puede desactivar aunque exista otro admin, por protección propia.
  assert.equal((await request(`/users/${registered.data.user.id}`, 'PUT', { active: 0 }, token)).status, 400);
  assert.equal((await request('/auth/me', 'GET', null, token)).data.user.permissions.sales, 'write');
  assert.equal((await request('/auth/me', 'GET', null, token)).data.user.profile.name, 'Administrador');
  const readCases = [
    ['/sales/invoice', ['Vendedor', 'Contador', 'Solo lectura']],
    ['/purchases/bill', ['Contador', 'Solo lectura']],
    ['/contacts', ['Vendedor', 'Contador', 'Solo lectura']],
    ['/items', ['Vendedor', 'Contador', 'Solo lectura']],
    ['/bank-accounts', ['Vendedor', 'Contador', 'Solo lectura']],
    ['/accounting/accounts', ['Contador', 'Solo lectura']],
    ['/reports/summary', ['Vendedor', 'Contador', 'Solo lectura']],
    ['/pos/registers', ['Cajero', 'Solo lectura']],
    ['/fixed-assets', ['Contador', 'Solo lectura']],
    ['/ecf/settings', ['Solo lectura']],
  ];
  for (const [url, allowed] of readCases) {
    for (const [name, session] of [['Vendedor', userToken], ['Contador', 'counter-token'], ['Solo lectura', 'reader-token']]) {
      assert.equal((await request(url, 'GET', null, session)).status === 200, allowed.includes(name), `${name} ${url}`);
    }
  }
  const matrix = [
    ['/auth/me', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo', 'Cajero']],
    ['/company', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/print-settings', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/search?q=a', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/contacts', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/items', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/taxes', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/retentions', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/number-templates', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/expense-categories', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/cost-centers', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/warehouses', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/price-lists', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/bank-accounts', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/sellers', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/sales/invoice', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/purchases/bill', ['Contador', 'Solo lectura', 'Usuario completo']],
    ['/reports/summary', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/reports/dashboard', ['Vendedor', 'Contador', 'Solo lectura', 'Usuario completo']],
    ['/reports/itbis', ['Contador', 'Solo lectura', 'Usuario completo']],
    ['/accounting/accounts', ['Contador', 'Solo lectura', 'Usuario completo']],
    ['/users', ['Usuario completo']],
    ['/mail-settings', ['Usuario completo']],
    ['/ecf/settings', ['Solo lectura', 'Usuario completo']],
    ['/pos/registers', ['Solo lectura', 'Usuario completo', 'Cajero']],
  ];
  const sessions = { Vendedor: userToken, Contador: 'counter-token', 'Solo lectura': 'reader-token', 'Usuario completo': 'full-token', Cajero: 'cashier-token' };
  for (const [url, allowed] of matrix) {
    for (const name of Object.keys(sessions)) {
      const response = await request(url, 'GET', null, sessions[name]);
      assert.equal(response.status, allowed.includes(name) ? 200 : 403, `${name} GET ${url}: ${JSON.stringify(response.data)}`);
    }
  }
  const purchaseContact = insert('contacts', { company_id: cid, name: 'Compra filtrada', is_client: 0, is_provider: 1 });
  insert('purchase_docs', { company_id: cid, doc_type: 'bill', number: 'SEARCH-ONLY-PURCHASE', contact_id: purchaseContact, date: '2026-01-01' });
  const sellerSearch = await request('/search?q=SEARCH-ONLY-PURCHASE', 'GET', null, userToken);
  assert.equal(sellerSearch.status, 200);
  assert.equal(sellerSearch.data.some((result) => result.kind === 'bill' || result.title === 'SEARCH-ONLY-PURCHASE'), false);
  const cashier = addUser('CashierMatrix', 'cashier');
  insert('sessions', { token: 'cashier-matrix', token_hash: hashToken('cashier-matrix'), user_id: cashier });
  for (const [url] of readCases) {
    assert.equal((await request(url, 'GET', null, 'cashier-matrix')).status === 200, url.startsWith('/pos/'), `Cajero ${url}`);
    assert.equal((await request(url, 'POST', {}, 'reader-token')).status, 403, `Solo lectura POST ${url}`);
  }
});
