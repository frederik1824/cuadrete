import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-perf-index-'));
process.env.DB_PATH = path.join(dir, 'perf.db');
const { db, insert } = await import('../src/db.js');

test('las consultas de alto volumen buscan por índices de compañía', () => {
  const cid = insert('companies', { name: 'Perf' });
  const contact = insert('contacts', { company_id: cid, name: 'Perf contact' });
  const item = insert('items', { company_id: cid, name: 'Perf item' });
  const insertDoc = db.prepare(`INSERT INTO sales_docs
    (company_id,doc_type,number,contact_id,date,status,subtotal,tax,total,paid,created_at)
    VALUES(?, 'invoice', ?, ?, '2026-01-01', 'open', 10, 0, 10, 0, '2026-01-01')`);
  const insertLine = db.prepare(`INSERT INTO sales_doc_lines (doc_id,item_id,description,quantity,price,subtotal,tax_amount,total,tax_rate)
    VALUES(?, ?, 'item', 1, 10, 10, 0, 10, 0)`);
  db.exec('BEGIN');
  try {
    for (let i = 0; i < 5000; i++) {
      const { lastInsertRowid } = insertDoc.run(cid, `P-${i}`, contact);
      insertLine.run(lastInsertRowid, item);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }

  const plans = [
    db.prepare(`EXPLAIN QUERY PLAN SELECT SUM(total-paid) FROM sales_docs WHERE company_id=? AND contact_id=? AND doc_type IN ('invoice','sales_debit_note') AND status='open'`).all(cid, contact),
    db.prepare(`EXPLAIN QUERY PLAN SELECT id FROM sales_docs WHERE company_id=? AND status='open' AND doc_type='invoice' AND due_date < '2026-02-01'`).all(cid),
    db.prepare('EXPLAIN QUERY PLAN SELECT * FROM sales_doc_lines WHERE doc_id=?').all(1),
    db.prepare('EXPLAIN QUERY PLAN SELECT * FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?').all(cid, item, 1),
  ].flat().map((row) => row.detail).join('\n');
  assert.match(plans, /idx_sales_contact_status/);
  assert.match(plans, /idx_sales_status_due/);
  assert.match(plans, /idx_sales_lines_doc/);
  assert.match(plans, /idx_inventory_item_warehouse/);
  assert.doesNotMatch(plans, /SCAN (sales_docs|sales_doc_lines|inventory_movements)/);
});

test.after(() => {
  try { db.close(); } catch { /* test process may already close it */ }
  rmSync(dir, { recursive: true, force: true });
});
