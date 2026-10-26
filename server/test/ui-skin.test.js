import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-ui-skin-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { UI_SKINS } = await import('../src/lib/ui-skins.js');

async function request(url, method = 'GET', body, token) {
  return new Promise((resolve, reject) => {
    const bytes = body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body));
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, setHeader() {}, getHeader() {}, removeHeader() {}, writeHead(status) { this.statusCode = status; }, write() {}, end(chunk) { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) }); } });
    app.handle(req, res, (error) => error && reject(error));
  });
}

test('estilo visual de empresa: valor inicial, permisos, persistencia y aislamiento', async (t) => {
  t.after(async () => { const { db } = await import('../src/db.js'); db.close(); rmSync(dir, { recursive: true, force: true }); });
  const a = await request('/auth/register', 'POST', { name: 'Admin Skin', email: 'skin-admin@test.local', password: 'Strong-secret-123', company_name: 'Empresa A', accept_terms: true });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  const tokenA = a.data.token, cidA = a.data.user.company_id;
  assert.equal(a.data.company.ui_skin, 'default');
  assert.equal((await request('/auth/login', 'POST', { email: 'skin-admin@test.local', password: 'Strong-secret-123' })).data.company.ui_skin, 'default');
  assert.equal((await request('/auth/me', 'GET', undefined, tokenA)).data.company.ui_skin, 'default');
  assert.equal((await request('/company', 'GET', undefined, tokenA)).data.ui_skin, 'default');
  const before = get('SELECT * FROM companies WHERE id=?', cidA);
  const itemCount = get('SELECT COUNT(*) AS n FROM items WHERE company_id=?', cidA).n;
  const invoiceCount = get('SELECT COUNT(*) AS n FROM sales_docs WHERE company_id=?', cidA).n;
  const cidB = insert('companies', { name: 'Empresa B' });
  const changed = await request('/company/ui-skin', 'PUT', { skin: 'flox', company_id: 99999 }, tokenA);
  assert.equal(changed.status, 200); assert.deepEqual(changed.data, { ui_skin: 'flox' });
  assert.equal((await request('/auth/me', 'GET', undefined, tokenA)).data.company.ui_skin, 'flox');
  assert.equal(get('SELECT ui_skin FROM companies WHERE id=?', cidB).ui_skin, 'default');
  assert.equal((await request('/company/ui-skin', 'PUT', { skin: 'default' }, tokenA)).data.ui_skin, 'default');
  const adminB = insert('users', { company_id: cidB, name: 'Admin B', email: 'skin-b@test.local', password_hash: 'x', role: 'admin' });
  const tokenB = 'skin-b-token'; insert('sessions', { token: hashToken(tokenB), token_hash: hashToken(tokenB), user_id: adminB });
  assert.equal(get('SELECT ui_skin FROM companies WHERE id=?', cidB).ui_skin, 'default');
  const member = insert('users', { company_id: cidA, name: 'Miembro', email: 'skin-member@test.local', password_hash: 'x', role: 'user' });
  const memberToken = 'skin-member-token'; insert('sessions', { token: hashToken(memberToken), token_hash: hashToken(memberToken), user_id: member });
  assert.equal((await request('/company/ui-skin', 'PUT', { skin: 'flox' }, memberToken)).status, 403);
  for (const body of [{ skin: 'rojo' }, { skin: '' }, { skin: 1 }, {}, undefined]) assert.equal((await request('/company/ui-skin', 'PUT', body, tokenA)).status, 400);
  assert.equal(get('SELECT ui_skin FROM companies WHERE id=?', cidA).ui_skin, 'default');
  const after = get('SELECT * FROM companies WHERE id=?', cidA);
  for (const key of Object.keys(before)) if (key !== 'ui_skin') assert.equal(after[key], before[key], `cambió companies.${key}`);
  assert.equal(get('SELECT COUNT(*) AS n FROM items WHERE company_id=?', cidA).n, itemCount);
  assert.equal(get('SELECT COUNT(*) AS n FROM sales_docs WHERE company_id=?', cidA).n, invoiceCount);
  assert.deepEqual(UI_SKINS, ['default', 'flox', 'fiscalpro']);
  const clientSource = fs.readFileSync(new URL('../../client/src/lib/skin.mjs', import.meta.url), 'utf8');
  const clientIds = [...clientSource.matchAll(/id: '([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(clientIds, UI_SKINS);
});
