import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-recurring-atomic-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { all, db, get, insert, seedCompany } = await import('../src/db.js');
const { runDue, advance } = await import('../src/routes/recurring.js');
const { today } = await import('../src/lib.js');
const { ensureLedger } = await import('../src/ledger.js');
const { runMigrations } = await import('../src/migrations.js');
runMigrations({ db, backupDir: path.join(dir, 'backups') });

test('cada ocurrencia recurrente confirma documento y next_date en una transacción', (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cid = insert('companies', { name: 'Empresa Recurrente' });
  seedCompany(cid);
  ensureLedger(cid);
  const tax = get('SELECT id FROM taxes WHERE company_id=? AND percentage=0', cid).id;
  const item = insert('items', { company_id: cid, type: 'service', name: 'Servicio', price: 10, cost: 0, tax_id: tax, track_inventory: 0 });
  const user = insert('users', { company_id: cid, name: 'Admin', email: 'recurring@test.local', password_hash: 'x' });
  insert('warehouses', { company_id: cid, name: 'Almacén principal', is_default: 1 });
  const contact = insert('contacts', { company_id: cid, name: 'Cliente recurrente', email: 'cliente@ejemplo.test', is_client: 1 });
  const account = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', cid).id;
  const category = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1', cid).id;
  const startDate = new Date(`${today()}T00:00:00Z`);
  startDate.setUTCDate(startDate.getUTCDate() - 2);
  const start = startDate.toISOString().slice(0, 10);
  const add = (kind, data) => insert('recurring_docs', {
    company_id: cid, kind, contact_id: kind === 'invoice' ? contact : null, template_id: kind === 'invoice' ? get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND is_default=1", cid).id : null,
    account_id: kind === 'payment_out' ? account : null, frequency_unit: 'day', frequency_every: 1, start_date: start,
    next_date: start, end_date: today(), active: 1, data: JSON.stringify(data), payment_term_days: 0, generate_as: 'draft', created_by: user,
  });
  const invoiceId = add('invoice', { lines: [{ item_id: item, quantity: 1, price: 10 }] });
  const paymentId = add('payment_out', { lines: [{ category_id: category, amount: 10 }] });
  db.exec(`CREATE TRIGGER fail_recurring_advance BEFORE UPDATE OF next_date ON recurring_docs
    WHEN NEW.id IN (${invoiceId}, ${paymentId}) BEGIN SELECT RAISE(ABORT, 'forced next_date failure'); END`);
  runDue(cid);
  assert.equal(get('SELECT COUNT(*) count FROM sales_docs WHERE recurring_id=?', invoiceId).count, 0);
  assert.equal(get('SELECT COUNT(*) count FROM payments WHERE recurring_id=?', paymentId).count, 0);
  for (const id of [invoiceId, paymentId]) {
    const row = get('SELECT next_date,last_error FROM recurring_docs WHERE id=?', id);
    assert.equal(row.next_date, start);
    assert.match(row.last_error, /forced next_date failure/, `recurring ${id}: ${row.last_error}`);
  }
  db.exec('DROP TRIGGER fail_recurring_advance');
  runDue(cid);
  assert.equal(get('SELECT COUNT(*) count FROM sales_docs WHERE recurring_id=?', invoiceId).count, 3);
  assert.equal(get('SELECT COUNT(*) count FROM payments WHERE recurring_id=?', paymentId).count, 3);
  for (const id of [invoiceId, paymentId]) {
    const row = get('SELECT next_date,last_error,active FROM recurring_docs WHERE id=?', id);
    assert.equal(row.next_date, advance(today(), 'day', 1));
    assert.equal(row.last_error, null);
    assert.equal(row.active, 0);
  }
  assert.deepEqual(all('SELECT date FROM sales_docs WHERE recurring_id=? ORDER BY date', invoiceId).map((r) => r.date), [start, advance(start, 'day', 1), today()]);
});
