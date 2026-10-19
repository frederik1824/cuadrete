import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-reports-export-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');

function request(url, token, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
      getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; },
      writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {},
      end(chunk) { resolve({ status: this.statusCode, headers: this.headers, text: String(chunk || '') }); },
    });
    app.handle(req, res, reject);
  });
}
const json = async (url, token) => {
  const response = await request(url, token);
  return { ...response, data: JSON.parse(response.text || '{}') };
};

test('familia D exporta facturas y calcula el resumen por empresa y período', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await request('/auth/register', '', 'POST', {
    name: 'Admin reportes', email: 'reports-export@test.local', password: 'Strong-secret-123', company_name: 'Exportes', accept_terms: true, demo: true,
  });
  const { token, user } = JSON.parse(registered.text);
  const cid = user.company_id;
  const contact = insert('contacts', { company_id: cid, name: 'Cliente, "Especial"', identification: '001-123' });
  const fiscalTemplate = insert('number_templates', { company_id: cid, name: 'Fiscal test', doc_type: 'invoice', prefix: 'B01', is_fiscal: 1 });
  insert('sales_docs', { company_id: cid, doc_type: 'invoice', template_id: fiscalTemplate, number: 'B01001', contact_id: contact, date: '2026-10-05', due_date: '2026-10-20', status: 'open', subtotal: 100, discount: 10, tax: 16.2, total: 106.2, paid: 20, payment_method: 'credit' });
  insert('sales_docs', { company_id: cid, doc_type: 'credit_note', number: 'B04001', contact_id: contact, date: '2026-10-06', status: 'closed', subtotal: 20, tax: 3.6, total: 23.6, paid: 0 });
  insert('sales_docs', { company_id: cid, doc_type: 'invoice', number: 'DRAFT', contact_id: contact, date: '2026-10-07', status: 'draft', subtotal: 70, tax: 12.6, total: 82.6 });
  insert('sales_docs', { company_id: cid, doc_type: 'invoice', number: 'VOID', contact_id: contact, date: '2026-10-08', status: 'void', subtotal: 80, tax: 14.4, total: 94.4 });
  const supplier = insert('contacts', { company_id: cid, name: 'Proveedor', is_client: 0, is_provider: 1 });
  const purchaseTemplate = insert('number_templates', { company_id: cid, name: 'Compra fiscal', doc_type: 'bill_fiscal', prefix: 'B11', is_fiscal: 1 });
  insert('purchase_docs', { company_id: cid, doc_type: 'bill', ncf: 'B11001', contact_id: supplier, date: '2026-10-10', status: 'open', subtotal: 50, tax: 9, total: 59, paid: 10, itbis_withheld: 2, isr_withheld: 1 });
  insert('purchase_docs', { company_id: cid, doc_type: 'bill', template_id: purchaseTemplate, contact_id: supplier, date: '2026-10-15', status: 'open', subtotal: 10, tax: 1.8, total: 11.8, paid: 0 });
  const bank = insert('bank_accounts', { company_id: cid, name: 'Banco test' });
  insert('bank_transactions', { company_id: cid, account_id: bank, date: '2026-10-11', amount: 40, reconciled: 0 });
  insert('bank_transactions', { company_id: cid, account_id: bank, date: '2026-10-12', amount: -10, reconciled: 1 });
  insert('closing_periods', { company_id: cid, year: 2026, month: 10, status: 'closed' });
  const otherCompany = insert('companies', { name: 'Otra empresa' });
  const otherContact = insert('contacts', { company_id: otherCompany, name: 'Ajeno' });
  insert('sales_docs', { company_id: otherCompany, doc_type: 'invoice', number: 'OTRA', contact_id: otherContact, date: '2026-10-05', status: 'open', total: 999 });

  const csv = await request('/reports/export/invoices?from=2026-10-01&to=2026-10-31', token);
  assert.equal(csv.status, 200);
  assert.match(csv.headers['Content-Type'], /text\/csv; charset=utf-8/);
  assert.equal(csv.headers['Content-Disposition'], 'attachment; filename="facturas_2026-10-01_2026-10-31.csv"');
  assert.equal(csv.text, '\uFEFFNúmero,NCF/e-CF,Fecha,Vencimiento,Cliente,RNC/Cédula,Vendedor,Condición,Subtotal,Descuento,ITBIS,Otros impuestos,Total,Retenciones,Cobrado,Saldo,Estado,Almacén\r\nB01001,B01001,2026-10-05,2026-10-20,"Cliente, ""Especial""",001-123,,Crédito,100.00,10.00,16.20,0.00,106.20,0.00,20.00,86.20,open,');
  const drafts = await request('/reports/export/invoices?from=2026-10-01&to=2026-10-31&status=draft', token);
  assert.match(drafts.text, /DRAFT,DRAFT/);
  const summary = await json('/reports/accountant-summary?from=2026-10-01&to=2026-10-31', token);
  assert.equal(summary.status, 200);
  assert.deepEqual(summary.data, {
    period: { from: '2026-10-01', to: '2026-10-31' }, sales_net: 70, itbis_charged: 12.6,
    purchases: 60, itbis_paid: 10.8, retentions_withheld_by_clients: 0, retentions_made: 3,
    receivables: 86.2, payables: 60.8, bank_unreconciled_count: 1, drafts_count: 1,
    voided_count: 1, docs_without_ncf_count: 1, period_closed: true,
  });

  const sellerId = insert('users', { company_id: cid, name: 'Vendedor', email: 'seller-export@test.local', password_hash: 'x', role: 'user' });
  const profiles = all('SELECT * FROM role_profiles WHERE company_id=?', cid);
  const sellerProfile = profiles.find((profile) => profile.name === 'Vendedor');
  const accountantProfile = profiles.find((profile) => profile.name === 'Contador');
  const sellerToken = 'seller-export-token';
  insert('users', { company_id: cid, name: 'Contador', email: 'accountant-export@test.local', password_hash: 'x', role: 'user', profile_id: accountantProfile.id });
  const accountantId = get('SELECT id FROM users WHERE email=?', 'accountant-export@test.local').id;
  insert('users', { company_id: cid, name: 'Vendedor perfil', email: 'seller-profile-export@test.local', password_hash: 'x', role: 'user', profile_id: sellerProfile.id });
  const profileSellerId = get('SELECT id FROM users WHERE email=?', 'seller-profile-export@test.local').id;
  insert('sessions', { token: sellerToken, token_hash: hashToken(sellerToken), user_id: profileSellerId });
  insert('sessions', { token: 'accountant-export-token', token_hash: hashToken('accountant-export-token'), user_id: accountantId });
  for (const pathName of ['/reports/export/invoices?from=2026-10-01&to=2026-10-31', '/reports/accountant-summary?from=2026-10-01&to=2026-10-31']) {
    assert.equal((await request(pathName, sellerToken)).status, 403);
    assert.equal((await request(pathName, 'accountant-export-token')).status, 200);
  }
  assert.ok(sellerId);
});
