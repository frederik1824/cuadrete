import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-ecf-inbox-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get } = await import('../src/db.js');

async function request(url, method = 'GET', body, token, contentType = 'application/json') {
  return await new Promise((resolve, reject) => {
    const bytes = body == null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method, url: `/api${url}`, headers: { 'content-type': contentType, 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; },
      removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {},
      end(chunk) { const text = String(chunk ?? ''); let data; try { data = JSON.parse(text); } catch { data = text; } resolve({ status: this.statusCode, data, headers: this.headers }); },
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('recibe el XML de proveedor e-CF, asocia proveedor y aprueba la factura', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await request('/auth/register', 'POST', {
    name: 'E-CF Admin', email: 'ecf-inbox@test.local', password: 'Strong-secret-123', company_name: 'E-CF Inbox', accept_terms: true, demo: true,
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const { token, user } = registered.data;
  const xml = `<?xml version="1.0"?><ECF><Encabezado><Emisor><RNCEmisor>131000002</RNCEmisor><RazonSocialEmisor>Proveedor XML SRL</RazonSocialEmisor><FechaEmision>15-03-2026</FechaEmision></Emisor><IdDoc><eNCF>E310000000001</eNCF></IdDoc><Totales><MontoGravadoTotal>100.00</MontoGravadoTotal><TotalITBIS>0.00</TotalITBIS><MontoTotal>100.00</MontoTotal></Totales></Encabezado></ECF>`;

  let uploaded = await request('/ecf/inbox/upload', 'POST', Buffer.from(xml), token, 'application/xml');
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  assert.deepEqual({ rnc: uploaded.data.rnc, name: uploaded.data.name, ncf: uploaded.data.ncf, date: uploaded.data.date, subtotal: uploaded.data.subtotal, itbis: uploaded.data.itbis, total: uploaded.data.total }, {
    rnc: '131000002', name: 'Proveedor XML SRL', ncf: 'E310000000001', date: '2026-03-15', subtotal: 100, itbis: 0, total: 100,
  });
  const providerId = uploaded.data.contact_id;
  const provider = get('SELECT * FROM contacts WHERE id=? AND company_id=?', providerId, user.company_id);
  assert.equal(provider.is_provider, 1);
  assert.equal(provider.identification, '131000002');

  uploaded = await request('/ecf/inbox/upload', 'POST', { xml }, token);
  assert.equal(uploaded.status, 201);
  assert.equal(uploaded.data.contact_id, providerId);
  assert.equal(get('SELECT COUNT(*) n FROM contacts WHERE company_id=? AND identification=?', user.company_id, '131000002').n, 1);

  const categoryId = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1', user.company_id).id;
  const approved = await request('/ecf/inbox/approve', 'POST', {
    contact_id: providerId, ncf: uploaded.data.ncf, date: uploaded.data.date,
    subtotal: uploaded.data.subtotal, itbis: uploaded.data.itbis, total: uploaded.data.total,
    items: [{ category_id: categoryId, description: 'Servicio recibido', quantity: 1, price: 100 }],
  }, token);
  assert.equal(approved.status, 201, JSON.stringify(approved.data));
  assert.equal(approved.data.ncf, 'E310000000001');
  assert.equal(approved.data.acknowledgement_xml, null);
  const bill = get('SELECT * FROM purchase_docs WHERE id=?', approved.data.purchase_doc_id);
  assert.equal(bill.doc_type, 'bill');
  assert.equal(bill.status, 'open');
  assert.equal(bill.contact_id, providerId);
  assert.equal(bill.total, 100);
  assert.equal(all('SELECT * FROM purchase_doc_lines WHERE doc_id=?', bill.id).length, 1);
  const entry = get("SELECT id FROM journal_entries WHERE company_id=? AND ref_type='purchase' AND ref_id=?", user.company_id, bill.id);
  assert.ok(entry, 'la aprobación debe contabilizar el documento');
  const balance = get('SELECT SUM(debit) debit, SUM(credit) credit FROM journal_lines WHERE entry_id=?', entry.id);
  assert.equal(Math.round(balance.debit * 100), Math.round(balance.credit * 100));

  const invalid = await request('/ecf/inbox/upload', 'POST', { xml: '<ECF><eNCF>bad</eNCF></ECF>' }, token);
  assert.equal(invalid.status, 400);
});
