import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ensureUniqueNumberingIndexes } from '../src/numbering-guards.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE sales_docs (id INTEGER PRIMARY KEY, company_id INT, doc_type TEXT, number TEXT, status TEXT, notes TEXT);
    CREATE TABLE payments (id INTEGER PRIMARY KEY, company_id INT, direction TEXT, number TEXT, status TEXT);
    CREATE TABLE purchase_docs (id INTEGER PRIMARY KEY, company_id INT, contact_id INT, ncf TEXT, status TEXT);
  `);
  return db;
}

test('crea índices parciales únicos idempotentes y permite anulados, vacíos y otras empresas', async () => {
  const db = fixture();
  const first = await ensureUniqueNumberingIndexes(db, { log: { warn() {} } });
  assert.equal(first.created.length, 3);
  assert.equal(first.skipped.length, 0);
  const second = await ensureUniqueNumberingIndexes(db, { log: { warn() {} } });
  assert.deepEqual(second.existing, first.created);
  for (const [table, cols, vals] of [
    ['sales_docs', 'company_id,doc_type,number,status', "1,'invoice','S1','open'"],
    ['payments', 'company_id,direction,number,status', "1,'in','P1','open'"],
    ['purchase_docs', 'company_id,contact_id,ncf,status', "1,7,'N1','open'"],
  ]) {
    db.exec(`INSERT INTO ${table} (${cols}) VALUES (${vals})`);
    assert.throws(() => db.exec(`INSERT INTO ${table} (${cols}) VALUES (${vals})`), /UNIQUE constraint failed/);
    const otherCompany = vals.replace(/^1,/, '2,');
    db.exec(`INSERT INTO ${table} (${cols}) VALUES (${otherCompany})`);
    const voidRow = vals.replace(/'open'$/, "'void'");
    db.exec(`INSERT INTO ${table} (${cols}) VALUES (${voidRow})`);
    const empty = vals.replace(/'[^']+','open'$/, "'','open'");
    db.exec(`INSERT INTO ${table} (${cols}) VALUES (${empty})`);
    db.exec(`INSERT INTO ${table} (${cols}) VALUES (${empty})`);
  }
  db.close();
});

test('permite saldos iniciales de clientes distintos con el mismo número y sigue rechazando facturas duplicadas', async () => {
  const db = fixture();
  await ensureUniqueNumberingIndexes(db, { log: { warn() {} } });
  db.exec(`
    INSERT INTO sales_docs (company_id,doc_type,number,status,notes)
      VALUES (1,'invoice','001','open','Documento de saldo inicial');
    INSERT INTO sales_docs (company_id,doc_type,number,status,notes)
      VALUES (1,'invoice','001','open','Documento de saldo inicial');
  `);
  db.exec("INSERT INTO sales_docs (company_id,doc_type,number,status,notes) VALUES (1,'invoice','002','open',NULL)");
  assert.throws(() => db.exec("INSERT INTO sales_docs (company_id,doc_type,number,status,notes) VALUES (1,'invoice','002','open',NULL)"), /UNIQUE constraint failed/);
  db.close();
});

test('omite solo índices conflictivos, conserva filas y reintenta al resolver duplicados', async () => {
  const db = fixture();
  db.exec(`INSERT INTO sales_docs (id,company_id,doc_type,number,status) VALUES (1,1,'invoice','DUP','open'),(2,1,'invoice','DUP','open')`);
  const before = db.prepare('SELECT * FROM sales_docs ORDER BY id').all();
  const warnings = [];
  const result = await ensureUniqueNumberingIndexes(db, { log: { warn: (message) => warnings.push(message) } });
  assert.deepEqual(result.created, ['idx_uq_payments_number', 'idx_uq_purchase_docs_ncf']);
  assert.deepEqual(result.skipped, [{ index: 'idx_uq_sales_docs_number', duplicates: 1 }]);
  assert.equal(warnings.length, 1);
  assert.deepEqual(db.prepare('SELECT * FROM sales_docs ORDER BY id').all(), before);
  db.exec('DELETE FROM sales_docs WHERE id=2');
  const retried = await ensureUniqueNumberingIndexes(db, { log: { warn() {} } });
  assert.deepEqual(retried.created, ['idx_uq_sales_docs_number']);
  db.close();
});
