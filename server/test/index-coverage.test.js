import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-pm-d1-'));
process.env.DB_PATH = path.join(dir, 'pm-d1.db');
await import('../src/ledger.js');
const { db, insert } = await import('../src/db.js');

test('PM-D1: consultas calientes usan índices y no recorren las tablas grandes', () => {
  const company = insert('companies', { name: 'PM-D1' });
  const contact = insert('contacts', { company_id: company, name: 'Contacto', identification: 'ID-1' });
  insert('items', { company_id: company, name: 'Artículo', reference: 'REF-1', barcode: 'BAR-1' });
  const plans = [
    ['items', 'SELECT id FROM items WHERE company_id=? AND active=1 ORDER BY name LIMIT 20', [company], 'idx_items_company_active_name'],
    ['items', 'SELECT id FROM items WHERE company_id=? AND reference=?', [company, 'REF-1'], 'idx_items_company_reference'],
    ['contacts', 'SELECT id FROM contacts WHERE company_id=? AND identification=?', [company, 'ID-1'], 'idx_contacts_company_identification'],
    ['journal_lines', 'SELECT * FROM journal_lines WHERE entry_id=?', [1], 'idx_journal_lines_entry'],
    ['payment_allocations', 'SELECT * FROM payment_allocations WHERE sales_doc_id=?', [1], 'idx_payment_allocations_sales_doc'],
    ['purchase_doc_lines', 'SELECT * FROM purchase_doc_lines WHERE doc_id=?', [1], 'idx_purchase_lines_doc'],
    ['inventory_movements', 'SELECT * FROM inventory_movements WHERE company_id=? AND item_id=?', [company, 1], 'idx_inventory_item_warehouse'],
  ];
  for (const [table, sql, params, index] of plans) {
    const detail = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map((row) => row.detail).join(' | ');
    assert.match(detail, new RegExp(index), `${table}: ${detail}`);
    assert.doesNotMatch(detail, new RegExp(`SCAN ${table}(?:\\s|$)`), `${table}: ${detail}`);
  }
  assert.ok(contact);
});

test('PM-D1: índices idempotentes y sin modificar datos ni integridad', () => {
  const before = Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
    .map(({ name }) => [name, db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get().n]));
  const pmIndexNames = ['idx_items_company_active_name', 'idx_items_company_reference', 'idx_items_company_barcode', 'idx_items_parent', 'idx_items_category',
    'idx_contacts_company_name', 'idx_contacts_company_identification', 'idx_contacts_company_system_key', 'idx_journal_lines_entry',
    'idx_payment_allocations_sales_doc', 'idx_payment_allocations_purchase_doc', 'idx_advance_applications_sales_doc',
    'idx_advance_applications_purchase_doc', 'idx_advance_applications_company', 'idx_sales_docs_contact', 'idx_purchase_docs_contact',
    'idx_purchase_docs_related', 'idx_sales_docs_recurring', 'idx_payments_recurring', 'idx_sales_docs_company_number',
    'idx_purchase_docs_company_contact_ncf', 'idx_purchase_doc_lines_item', 'idx_bank_transactions_account_id',
    'idx_inventory_movements_warehouse', 'idx_sales_doc_lines_item'];
  const definitions = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name IN (" + pmIndexNames.map(() => '?').join(',') + ")")
    .all(...pmIndexNames)
    .map((row) => row.sql.replace(/^CREATE INDEX /, 'CREATE INDEX IF NOT EXISTS '));
  assert.ok(definitions.length >= 25);
  for (let i = 0; i < 2; i++) for (const sql of definitions) db.exec(sql);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  for (const [name, count] of Object.entries(before)) assert.equal(db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get().n, count, name);
});

test('PM-D1: reiniciar db.js sobre la misma base existente no falla', (t) => {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./src/db.js')"], {
    cwd: path.resolve('.'), env: { ...process.env, DB_PATH: process.env.DB_PATH }, encoding: 'utf8',
  });
  assert.equal(child.status, 0, child.stderr);
  t.after(() => { try { db.close(); } catch {} rmSync(dir, { recursive: true, force: true }); });
});
