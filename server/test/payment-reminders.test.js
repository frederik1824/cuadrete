import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import nodemailer from 'nodemailer';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-reminders-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert, run } = await import('../src/db.js');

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
      end(chunk) { const text = String(chunk ?? ''); try { resolve({ status: this.statusCode, data: JSON.parse(text) }); } catch { resolve({ status: this.statusCode, data: text }); } },
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('procesa recordatorios vencidos, respeta frecuencia y omite facturas pagadas', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const originalCreateTransport = nodemailer.createTransport;
  const messages = [];
  nodemailer.createTransport = () => ({ sendMail: async (message) => { messages.push(message); return { messageId: 'mocked' }; } });
  t.after(() => { nodemailer.createTransport = originalCreateTransport; });

  const registered = await request('/auth/register', 'POST', {
    name: 'Admin Cobros', email: 'cobros@test.local', password: 'Strong-secret-123', company_name: 'Empresa Cobros', accept_terms: true, demo: true,
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const { token, user } = registered.data;
  const cid = user.company_id;

  const defaults = await request('/mail-settings', 'GET', undefined, token);
  assert.equal(defaults.data.reminders_enabled, false);
  assert.equal(defaults.data.reminder_frequency_days, 3);
  const saved = await request('/mail-settings', 'PUT', {
    host: 'smtp.test.local', port: 587, from_email: 'cobros@empresa.test', reminders_enabled: true,
    reminder_frequency_days: 3, payment_instructions: 'Transfiere a la cuenta corriente y envía el comprobante.',
  }, token);
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.reminders_enabled, true);

  const c1 = insert('contacts', { company_id: cid, name: 'Cliente A', email: 'cliente.a@example.test', is_client: 1 });
  const c2 = insert('contacts', { company_id: cid, name: 'Cliente B', email: 'cliente.b@example.test', is_client: 1 });
  const c3 = insert('contacts', { company_id: cid, name: 'Cliente Cerrado', email: 'cerrado@example.test', is_client: 1 });
  const c4 = insert('contacts', { company_id: cid, name: 'Cliente Saldo Cero', email: 'cero@example.test', is_client: 1 });
  const makeInvoice = (contactId, number, status, total, paid) => insert('sales_docs', {
    company_id: cid, doc_type: 'invoice', number, contact_id: contactId, date: '2020-01-01', due_date: '2020-01-10',
    status, subtotal: total, tax: 0, total, paid,
  });
  const eligible = makeInvoice(c1, 'FV-COBRO-1', 'open', 125.5, 25.5);
  const recentlyReminded = makeInvoice(c2, 'FV-COBRO-2', 'open', 80, 0);
  makeInvoice(c3, 'FV-COBRO-3', 'closed', 100, 100);
  makeInvoice(c4, 'FV-COBRO-4', 'open', 100, 100);
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  insert('doc_events', { company_id: cid, doc_kind: 'sales', doc_id: recentlyReminded, event: 'payment_reminder', detail: 'Recordatorio enviado a cliente.b@example.test', created_at: yesterday });

  const processed = await request('/delivery/reminders/process', 'POST', {}, token);
  assert.equal(processed.status, 200, JSON.stringify(processed.data));
  assert.deepEqual(processed.data, { ok: true, processed: 2, sent: 1, skipped: 1 });
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].to, ['cliente.a@example.test']);
  assert.equal(messages[0].subject, 'Recordatorio de pago: Factura FV-COBRO-1 - Empresa Cobros');
  assert.match(messages[0].html, /Cliente A/);
  assert.match(messages[0].html, /FV-COBRO-1/);
  assert.match(messages[0].html, /RD\$ 100\.00/);
  assert.match(messages[0].html, /Transfiere a la cuenta corriente/);
  const event = get("SELECT * FROM doc_events WHERE company_id=? AND doc_kind='sales' AND doc_id=? AND event='payment_reminder'", cid, eligible);
  assert.equal(event.detail, 'Recordatorio enviado a cliente.a@example.test');

  const repeated = await request('/delivery/reminders/process', 'POST', {}, token);
  assert.deepEqual(repeated.data, { ok: true, processed: 2, sent: 0, skipped: 2 });
  assert.equal(messages.length, 1);

  run('UPDATE companies SET mail_settings=? WHERE id=?', JSON.stringify({ ...JSON.parse(get('SELECT mail_settings FROM companies WHERE id=?', cid).mail_settings), reminders_enabled: false }), cid);
  const disabled = await request('/delivery/reminders/process', 'POST', {}, token);
  assert.deepEqual(disabled.data, { ok: true, processed: 0, sent: 0, skipped: 0 });
});
