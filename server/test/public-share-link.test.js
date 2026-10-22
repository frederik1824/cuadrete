import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'public-share-link-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert, run, db } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');

function request(method, url, token, body, remoteAddress = '127.0.0.1') {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, socket: { remoteAddress }, httpVersion: '1.1', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) } });
    const chunks = []; const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s) { this.statusCode = s; }, write(c) { if (c) chunks.push(Buffer.from(c)); }, end(c) { if (c) chunks.push(Buffer.from(c)); resolve({ status: this.statusCode, headers: this.headers, body: Buffer.concat(chunks).toString() }); } });
    app.handle(req, res, (error) => resolve({ status: error?.status || 500, headers: {}, body: String(error) }));
  });
}

test('enlaces públicos expiran, rotan, se limitan por IP y llevan cabeceras', async (t) => {
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const reg = await request('POST', '/auth/register', null, { name: 'Admin Share', email: 'share@test.local', password: 'Strong-pass-22', company_name: 'Empresa Share', accept_terms: true, demo: true });
  const account = JSON.parse(reg.body);
  const cid = account.user.company_id;
  const contact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cid);
  const id = insert('sales_docs', { company_id: cid, doc_type: 'invoice', number: 'SHARE-01', contact_id: contact.id, date: '2026-10-21', status: 'open', subtotal: 10, tax: 0, total: 10, paid: 0 });
  const share = () => request('POST', `/sales/invoice/${id}/share`, account.token, {});

  const first = JSON.parse((await share()).body);
  let row = get('SELECT share_token,share_token_expires_at FROM sales_docs WHERE id=?', id);
  assert.equal(first.token, row.share_token);
  assert.ok(Math.abs(Date.parse(row.share_token_expires_at) - (Date.now() + 90 * 86400000)) < 2000);
  const refreshed = await share();
  assert.equal(JSON.parse(refreshed.body).token, first.token);
  const renewedExpiry = get('SELECT share_token_expires_at FROM sales_docs WHERE id=?', id).share_token_expires_at;
  assert.ok(Date.parse(renewedExpiry) >= Date.parse(row.share_token_expires_at));

  run("UPDATE sales_docs SET share_token_expires_at='2000-01-01T00:00:00.000Z' WHERE id=?", id);
  const expired = await request('GET', `/public/docs/${first.token}.pdf`, null, undefined, '198.51.100.11');
  const missing = await request('GET', '/public/docs/xxxxxxxxxxxxxxxxxxxxxxxx.pdf', null, undefined, '198.51.100.12');
  assert.equal(expired.status, 404); assert.equal(expired.body, missing.body);
  const rotated = JSON.parse((await share()).body);
  assert.notEqual(rotated.token, first.token);

  run('UPDATE sales_docs SET share_token_expires_at=NULL WHERE id=?', id);
  const legacy = await request('GET', `/public/docs/${rotated.token}.pdf`, null, undefined, '198.51.100.13');
  assert.equal(legacy.status, 200);
  assert.equal(legacy.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(legacy.headers['referrer-policy'], 'no-referrer');
  assert.equal(legacy.headers['cache-control'], 'private, no-store');

  for (let i = 0; i < 60; i++) await request('GET', '/public/docs/xxxxxxxxxxxxxxxxxxxxxxxx.pdf', null, undefined, '198.51.100.20');
  const limited = await request('GET', '/public/docs/xxxxxxxxxxxxxxxxxxxxxxxx.pdf', null, undefined, '198.51.100.20');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['retry-after']) >= 1);
  assert.equal((await request('GET', '/public/docs/xxxxxxxxxxxxxxxxxxxxxxxx.pdf', null, undefined, '198.51.100.21')).status, 404);

  const revoke = await request('DELETE', `/sales/invoice/${id}/share`, account.token);
  assert.equal(revoke.status, 200);
  assert.equal(get('SELECT share_token FROM sales_docs WHERE id=?', id).share_token, null);
});
