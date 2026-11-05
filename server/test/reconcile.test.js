import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { reconcile, RECONCILE_CHECK_IDS } from '../src/reconcile.js';

function fixture() {
  const d = new DatabaseSync(':memory:');
  d.exec(`
    CREATE TABLE sales_docs (id INTEGER PRIMARY KEY, company_id INT, doc_type TEXT, number TEXT, status TEXT, total REAL, paid REAL DEFAULT 0, related_id INT, itbis_withheld REAL DEFAULT 0, isr_withheld REAL DEFAULT 0, template_id INT, notes TEXT, opening_batch_id INTEGER);
    CREATE TABLE sales_doc_lines (id INTEGER PRIMARY KEY, doc_id INT, total REAL);
    CREATE TABLE purchase_docs (id INTEGER PRIMARY KEY, company_id INT, contact_id INT, doc_type TEXT, number TEXT, ncf TEXT, status TEXT, total REAL, paid REAL DEFAULT 0, related_id INT, itbis_withheld REAL DEFAULT 0, isr_withheld REAL DEFAULT 0);
    CREATE TABLE purchase_doc_lines (id INTEGER PRIMARY KEY, doc_id INT, total REAL);
    CREATE TABLE payments (id INTEGER PRIMARY KEY, company_id INT, direction TEXT, number TEXT, amount REAL, status TEXT DEFAULT 'open');
    CREATE TABLE payment_allocations (id INTEGER PRIMARY KEY, payment_id INT, sales_doc_id INT, purchase_doc_id INT, amount REAL);
    CREATE TABLE advance_applications (id INTEGER PRIMARY KEY, payment_id INT, sales_doc_id INT, purchase_doc_id INT, amount REAL);
    CREATE TABLE journal_entries (id INTEGER PRIMARY KEY, company_id INT, ref_type TEXT, date TEXT, ref_id INT);
    CREATE TABLE journal_lines (id INTEGER PRIMARY KEY, entry_id INT, debit REAL, credit REAL);
    CREATE TABLE items (id INTEGER PRIMARY KEY, company_id INT, type TEXT, track_inventory INT, quantity REAL);
    CREATE TABLE inventory_movements (id INTEGER PRIMARY KEY, company_id INT, item_id INT, ref_type TEXT, ref_id INT, quantity REAL);
    CREATE TABLE bank_transactions (id INTEGER PRIMARY KEY, company_id INT, ref_type TEXT, ref_id INT);
    CREATE TABLE number_templates (id INTEGER PRIMARY KEY, company_id INT, prefix TEXT);
  `);
  return d;
}
const counts = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c.count]));

test('datos coherentes: sin hallazgos', () => {
  const d = fixture();
  d.exec(`
    INSERT INTO sales_docs (id,company_id,doc_type,number,status,total,paid,related_id,itbis_withheld,isr_withheld,template_id,notes) VALUES (1,1,'invoice','B0200000001','closed',118,118,NULL,0,0,NULL,NULL);
    INSERT INTO sales_doc_lines VALUES (1,1,100),(2,1,18);
    INSERT INTO payments VALUES (1,1,'in','P1',118,'open');
    INSERT INTO payment_allocations VALUES (1,1,1,NULL,118);
    INSERT INTO journal_entries VALUES (1,1,'sales','2026-10-01',1);
    INSERT INTO journal_lines VALUES (1,1,118,0),(2,1,0,100),(3,1,0,18);
    INSERT INTO journal_entries VALUES (2,1,'payment','2026-10-01',1);
    INSERT INTO journal_lines VALUES (4,2,118,118);
    INSERT INTO bank_transactions VALUES (1,1,'payment_in',1);
  `);
  const r = reconcile(d);
  assert.equal(r.ok, true, JSON.stringify(r.checks.filter((c) => c.count)));
  assert.deepEqual(Object.keys(counts(r)), RECONCILE_CHECK_IDS);
});

test('detecta cada tipo de descuadre sin exponer datos personales', () => {
  const d = fixture();
  d.exec(`
    -- total distinto de líneas, pagado inventado, estado cerrado sin pagar completo
    INSERT INTO sales_docs (id,company_id,doc_type,number,status,total,paid,related_id,itbis_withheld,isr_withheld,template_id,notes) VALUES (1,1,'invoice','B0200000001','closed',200,100,NULL,0,0,NULL,NULL);
    INSERT INTO sales_doc_lines VALUES (1,1,150);
    -- NCF repetido en la misma empresa (en otra empresa es válido)
    INSERT INTO sales_docs (id,company_id,doc_type,number,status,total,paid,related_id,itbis_withheld,isr_withheld,template_id,notes) VALUES (2,1,'invoice','B0200000001','open',50,0,NULL,0,0,NULL,NULL);
    INSERT INTO sales_docs (id,company_id,doc_type,number,status,total,paid,related_id,itbis_withheld,isr_withheld,template_id,notes) VALUES (3,2,'invoice','B0200000001','open',50,0,NULL,0,0,NULL,NULL);
    -- pago con más asignado que su monto
    INSERT INTO payments VALUES (1,1,'in','P1',100,'open');
    INSERT INTO payment_allocations VALUES (1,1,2,NULL,70),(2,1,2,NULL,70);
    -- compra con total distinto de líneas
    INSERT INTO purchase_docs VALUES (1,1,1,'bill',NULL,NULL,'open',90,0,NULL,0,0);
    INSERT INTO purchase_doc_lines VALUES (1,1,80);
    -- asiento descuadrado y asiento vacío
    INSERT INTO journal_entries VALUES (1,1,'manual','2026-10-01',NULL),(2,1,'manual','2026-10-02',NULL);
    INSERT INTO journal_lines VALUES (1,1,100,0),(2,1,0,90);
  `);
  const c = counts(reconcile(d));
  assert.equal(c.sales_total_vs_lines, 1);
  assert.equal(c.purchase_total_vs_lines, 1);
  assert.equal(c.sales_paid_vs_applications, 2); // doc 1 (pagado 100, esperado 0) y doc 2 (pagado 0, esperado 70+70)
  assert.equal(c.sales_status_vs_paid, 1); // doc 1 cerrado sin estar pagado por completo
  assert.equal(c.journal_unbalanced, 1);
  assert.equal(c.journal_empty, 1);
  assert.equal(c.payment_over_allocated, 1);
  assert.equal(c.sales_number_duplicated, 1);
  const dup = reconcile(d).checks.find((x) => x.id === 'sales_number_duplicated').sample[0];
  assert.equal(dup.company_id, 1);
  assert.equal(dup.copies, 2);
});

test('la conciliación no escribe: sobre una base de solo lectura no falla ni cambia filas', () => {
  const d = fixture();
  d.exec("INSERT INTO sales_docs (id,company_id,doc_type,number,status,total,paid,related_id,itbis_withheld,isr_withheld,template_id,notes) VALUES (1,1,'invoice','X1','open',10,0,NULL,0,0,NULL,NULL)");
  const before = d.prepare('SELECT COUNT(*) n, SUM(paid) p FROM sales_docs').get();
  reconcile(d);
  assert.deepEqual(d.prepare('SELECT COUNT(*) n, SUM(paid) p FROM sales_docs').get(), before);
});

test('la conciliación detecta números duplicados de ventas, pagos y compras y queda limpia tras excluir anulados', () => {
  const d = fixture();
  d.exec(`
    INSERT INTO sales_docs (id,company_id,doc_type,number,status,total,paid,related_id,itbis_withheld,isr_withheld,template_id,notes) VALUES (1,1,'invoice','S1','open',1,0,NULL,0,0,NULL,NULL),(2,1,'invoice','S1','open',1,0,NULL,0,0,NULL,NULL);
    INSERT INTO payments VALUES (1,1,'in','P1',1,'open'),(2,1,'in','P1',1,'open');
    INSERT INTO purchase_docs VALUES (1,1,7,'bill',NULL,'N1','open',1,0,NULL,0,0),(2,1,7,'bill',NULL,'N1','open',1,0,NULL,0,0);
  `);
  let r = reconcile(d);
  assert.equal(r.checks.find((c) => c.id === 'sales_number_duplicated').count, 1);
  assert.equal(r.checks.find((c) => c.id === 'payment_number_duplicated').count, 1);
  assert.equal(r.checks.find((c) => c.id === 'purchase_ncf_duplicated').count, 1);
  d.exec("UPDATE sales_docs SET status='void'; UPDATE payments SET status='void'; UPDATE purchase_docs SET status='void'");
  r = reconcile(d);
  for (const id of ['sales_number_duplicated', 'payment_number_duplicated', 'purchase_ncf_duplicated'])
    assert.equal(r.checks.find((c) => c.id === id).count, 0);
  d.close();
});

test('las nueve comprobaciones nuevas detectan solo sus defectos y devuelven columnas no personales', () => {
  const d = fixture();
  d.exec(`
    INSERT INTO items VALUES (1,1,'product',1,5);
    INSERT INTO inventory_movements VALUES (1,1,1,'sale',1,-2);
    INSERT INTO sales_docs (id,company_id,doc_type,number,status,total,paid,related_id,itbis_withheld,isr_withheld,template_id,notes) VALUES (1,1,'invoice','B01','open',10,0,NULL,0,0,NULL,NULL);
    INSERT INTO sales_docs (id,company_id,doc_type,number,status,total,paid,related_id,itbis_withheld,isr_withheld,template_id,notes) VALUES (2,1,'invoice','B03','void',10,0,NULL,0,0,1,NULL);
    INSERT INTO sales_docs (id,company_id,doc_type,number,status,total,paid,related_id,itbis_withheld,isr_withheld,template_id,notes) VALUES (3,1,'credit_note','C02','open',10,0,1,0,0,1,NULL);
    INSERT INTO purchase_docs VALUES (1,1,1,'bill',NULL,NULL,'open',10,0,NULL,0,0);
    INSERT INTO payments VALUES (10,1,'in','P10',10,'open');
    INSERT INTO journal_entries VALUES (10,1,'sales','2026-01-01',999);
    INSERT INTO journal_entries VALUES (11,1,'sales','2026-01-02',3);
    INSERT INTO journal_entries VALUES (12,1,'sales','2026-01-03',2);
    INSERT INTO inventory_movements VALUES (2,1,1,'sale',2,-1);
    INSERT INTO bank_transactions VALUES (1,1,'payment_in',999);
    INSERT INTO number_templates VALUES (1,1,'B');
    UPDATE sales_docs SET template_id=1 WHERE id IN (1,2);
    UPDATE sales_docs SET template_id=NULL WHERE id=3;
  `);
  const r = reconcile(d); const c = counts(r);
  for (const id of ['inventory_vs_movements','sales_doc_without_journal','purchase_doc_without_journal','payment_without_journal','payment_without_bank_tx','bank_tx_orphan_payment','journal_orphan_document','inventory_movement_of_void_document','sales_number_gaps']) assert.equal(c[id],1,id);
  for (const check of r.checks) for (const row of check.sample) assert.ok(Object.keys(row).every(k => !/name|email|contact|description|note|address/i.test(k)), `${check.id}: ${Object.keys(row)}`);
  assert.deepEqual({...r.checks.find(x=>x.id==='sales_number_gaps').sample[0]}, {company_id:1,prefix:'B',used:2,min:1,max:3});
});
