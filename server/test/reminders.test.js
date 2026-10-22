import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-reminders-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { processReminders, setMailTransportForTests } = await import('../src/routes/delivery.js');
const { get, insert, run } = await import('../src/db.js');

test('procesa recordatorios, respeta frecuencia, registra fallos y omite correos inválidos y facturas pagadas', async (t) => {
  t.after(() => setMailTransportForTests(null));

  const companyId = insert('companies', { name: 'Empresa Recordatorios', email: 'admin@test.local' });
  const saveSettings = (settings) => run('UPDATE companies SET mail_settings=? WHERE id=?', JSON.stringify(settings), companyId);
  saveSettings({ reminders_enabled: false, reminder_frequency_days: 3, from_email: 'cobros@empresa.test' });

  const contact = (name, email) => insert('contacts', { company_id: companyId, name, email, is_client: 1 });
  const valid = contact('Cliente válido', 'cliente@example.test');
  const invalid = contact('Cliente sin correo válido', 'correo-invalido');
  const paid = contact('Cliente pagado', 'pagado@example.test');
  const invoice = (contactId, number, status = 'open', total = 100, paidAmount = 0) => insert('sales_docs', {
    company_id: companyId, doc_type: 'invoice', number, contact_id: contactId, date: '2020-01-01', due_date: '2020-01-02',
    status, subtotal: total, tax: 0, total, paid: paidAmount,
  });
  const validInvoice = invoice(valid, 'FV-1');
  const invalidInvoice = invoice(invalid, 'FV-2');
  const paidInvoice = invoice(paid, 'FV-3', 'closed', 100, 100);
  const messages = [];
  setMailTransportForTests(async (_settings, message) => {
    messages.push(message);
    return { messageId: 'mocked' };
  });

  assert.deepEqual(await processReminders(companyId), { ok: true, processed: 0, sent: 0, skipped: 0 });
  assert.equal(messages.length, 0);

  saveSettings({ reminders_enabled: true, reminder_frequency_days: 3, from_email: 'cobros@empresa.test' });
  const first = await processReminders(companyId);
  assert.deepEqual(first, { ok: true, processed: 2, sent: 1, skipped: 1 });
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].to, ['cliente@example.test']);
  assert.ok(get("SELECT id FROM doc_events WHERE company_id=? AND doc_id=? AND event='payment_reminder'", companyId, validInvoice));
  assert.equal(get('SELECT COUNT(*) count FROM doc_events WHERE company_id=? AND doc_id=?', companyId, paidInvoice).count, 0);

  assert.deepEqual(await processReminders(companyId), { ok: true, processed: 2, sent: 0, skipped: 2 });
  assert.equal(messages.length, 1);

  const failingContact = contact('Cliente con SMTP fallido', 'fallo@example.test');
  const failingInvoice = invoice(failingContact, 'FV-4');
  setMailTransportForTests(async () => { throw new Error('SMTP no disponible para pruebas'); });
  const failure = await processReminders(companyId);
  assert.deepEqual(failure, { ok: true, processed: 3, sent: 0, skipped: 3 });
  const failureEvent = get("SELECT detail FROM doc_events WHERE company_id=? AND doc_id=? AND event='payment_reminder_error'", companyId, failingInvoice);
  assert.match(failureEvent.detail, /SMTP no disponible/);
  const again = await processReminders(companyId);
  assert.deepEqual(again, { ok: true, processed: 3, sent: 0, skipped: 3 });
  assert.equal(get("SELECT COUNT(*) count FROM doc_events WHERE company_id=? AND doc_id=? AND event='payment_reminder_error'", companyId, failingInvoice).count, 1);
});

test('dos procesos concurrentes reservan una sola factura antes del envío', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.after(() => setMailTransportForTests(null));
  const companyId = insert('companies', { name: 'Empresa Concurrente', email: 'admin@test.local', mail_settings: JSON.stringify({ reminders_enabled: true, reminder_frequency_days: 3, from_email: 'cobros@empresa.test' }) });
  const contact = insert('contacts', { company_id: companyId, name: 'Cliente', email: 'cliente@ejemplo.test', is_client: 1 });
  const docId = insert('sales_docs', { company_id: companyId, doc_type: 'invoice', number: 'FV-CONC', contact_id: contact, date: '2020-01-01', due_date: '2020-01-02', status: 'open', subtotal: 100, tax: 0, total: 100, paid: 0 });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let sends = 0;
  setMailTransportForTests(async () => { sends++; await gate; return {}; });
  const first = processReminders(companyId);
  const second = processReminders(companyId);
  await new Promise((resolve) => setImmediate(resolve));
  release();
  const results = await Promise.all([first, second]);
  assert.equal(sends, 1);
  assert.equal(results.reduce((n, r) => n + r.sent, 0), 1);
  assert.equal(get('SELECT COUNT(*) count FROM doc_events WHERE company_id=? AND doc_id=? AND event=?', companyId, docId, 'payment_reminder_pending').count, 0);
  assert.equal(get('SELECT COUNT(*) count FROM doc_events WHERE company_id=? AND doc_id=? AND event=?', companyId, docId, 'payment_reminder').count, 1);
});
