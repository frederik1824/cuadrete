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
    Object.assign(req, { method, url: `/api${url}`, socket: { remoteAddress }, httpVersion: '1.1', headers: { host: 'localhost:4000', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) } });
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
  const portal = await request('GET', `/public/portal/docs/${first.token}`, null);
  assert.equal(portal.status, 200);
  assert.equal(portal.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(portal.headers['cache-control'], 'no-store');
  const portalData = JSON.parse(portal.body);
  assert.equal('company_id' in portalData.company, false);
  assert.equal('id' in portalData.contact, false);
  assert.equal('receipt_img' in (portalData.customer_reports[0] || {}), false);
  const statement = await request('GET', `/public/portal/docs/${first.token}/statement`, null);
  assert.equal(statement.status, 200);
  assert.equal('id' in (JSON.parse(statement.body).invoices[0] || {}), false);
  const report = (body) => request('POST', `/public/portal/docs/${first.token}/payment-report`, null, body);
  const reportData = { amount: 2, reference: 'REF-1', date: '2026-10-20' };
  assert.equal((await report({ ...reportData, amount: 11 })).status, 400);
  assert.equal((await report({ ...reportData, receipt_img: 'data:image/svg+xml;base64,PHN2Zz4=' })).status, 400);
  assert.equal((await report({ ...reportData, receipt_img: 'data:image/png;base64,SGVsbG8=' })).status, 400);
  const oversized = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(1.5 * 1024 * 1024)]).toString('base64');
  assert.equal((await report({ ...reportData, receipt_img: `data:image/png;base64,${oversized}` })).status, 400);
  for (let i = 0; i < 5; i += 1) insert('customer_payment_reports', {
    company_id: cid, doc_id: id, contact_id: contact.id, amount: 1, reference: `PENDING-${i}`, date: '2026-10-20', status: 'pending',
  });
  assert.equal((await report(reportData)).status, 429);
  const refreshed = await share();
  assert.equal(JSON.parse(refreshed.body).token, first.token);
  const renewedExpiry = get('SELECT share_token_expires_at FROM sales_docs WHERE id=?', id).share_token_expires_at;
  assert.ok(Date.parse(renewedExpiry) >= Date.parse(row.share_token_expires_at));

  run("UPDATE sales_docs SET share_token_expires_at='2000-01-01T00:00:00.000Z' WHERE id=?", id);
  const expired = await request('GET', `/public/docs/${first.token}.pdf`, null, undefined, '198.51.100.11');
  const missing = await request('GET', '/public/docs/xxxxxxxxxxxxxxxxxxxxxxxx.pdf', null, undefined, '198.51.100.12');
  assert.equal(expired.status, 404); assert.equal(expired.body, missing.body);
  for (const [method, suffix, body] of [['GET', '', undefined], ['GET', '/statement', undefined], ['POST', '/payment-report', reportData]]) {
    const response = await request(method, `/public/portal/docs/${first.token}${suffix}`, null, body);
    assert.equal(response.status, 404);
    assert.match(response.body, /El enlace no es válido o no está disponible/);
  }
  const rotated = JSON.parse((await share()).body);
  assert.notEqual(rotated.token, first.token);

  run('UPDATE sales_docs SET share_token_expires_at=NULL WHERE id=?', id);
  const legacy = await request('GET', `/public/docs/${rotated.token}.pdf`, null, undefined, '198.51.100.13');
  assert.equal(legacy.status, 200);
  assert.equal(legacy.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(legacy.headers['referrer-policy'], 'no-referrer');
  assert.equal(legacy.headers['cache-control'], 'private, no-store');

  run("UPDATE sales_docs SET status='draft' WHERE id=?", id);
  for (const [method, suffix, body] of [['GET', '', undefined], ['GET', '/statement', undefined], ['POST', '/payment-report', reportData]])
    assert.equal((await request(method, `/public/portal/docs/${rotated.token}${suffix}`, null, body)).status, 404);
  run("UPDATE sales_docs SET status='open' WHERE id=?", id);

  for (let i = 0; i < 60; i++) await request('GET', '/public/docs/xxxxxxxxxxxxxxxxxxxxxxxx.pdf', null, undefined, '198.51.100.20');
  const limited = await request('GET', '/public/docs/xxxxxxxxxxxxxxxxxxxxxxxx.pdf', null, undefined, '198.51.100.20');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['retry-after']) >= 1);
  assert.equal((await request('GET', '/public/docs/xxxxxxxxxxxxxxxxxxxxxxxx.pdf', null, undefined, '198.51.100.21')).status, 404);

  const revoke = await request('DELETE', `/sales/invoice/${id}/share`, account.token);
  assert.equal(revoke.status, 200);
  assert.equal(get('SELECT share_token FROM sales_docs WHERE id=?', id).share_token, null);
  for (const [method, suffix, body] of [['GET', '', undefined], ['GET', '/statement', undefined], ['POST', '/payment-report', reportData]])
    assert.equal((await request(method, `/public/portal/docs/${rotated.token}${suffix}`, null, body)).status, 404);
});
