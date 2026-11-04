import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { reconcile } from '../../server/src/reconcile.js';
import { args } from './lib.mjs';
try {
  const options = args();
  if (!options.db || !options.writes) throw new Error('Se requieren --db y --writes');
  const writes = JSON.parse(readFileSync(options.writes, 'utf8'));
  if (!Array.isArray(writes)) throw new Error('writes debe ser una lista por empresa');
  const db = new DatabaseSync(options.db, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all();
    const foreignKeys = db.prepare('PRAGMA foreign_key_check').all();
    const reconciliation = reconcile(db);
    const missing = [];
    for (const c of writes) {
      if (!Number.isInteger(c.companyId)) throw new Error('companyId inválido');
      // También admite tokens de la siembra, sin imprimirlos.
      for (const [key, table] of [['invoiceIds','sales_docs'], ['paymentIds','payments'], ['entryIds','journal_entries'], ['openInvoiceIds','sales_docs']]) {
        if (c[key] !== undefined && !Array.isArray(c[key])) throw new Error(`${key} inválido`);
        for (const id of c[key] || []) {
          const row = db.prepare(`SELECT company_id FROM ${table} WHERE id=?`).get(id);
          if (!row || row.company_id !== c.companyId) missing.push({ companyId: c.companyId, type: key, id, actualCompanyId: row?.company_id ?? null });
        }
      }
    }
    const duplicateNumbers = db.prepare("SELECT company_id,doc_type,number,COUNT(*) copies FROM sales_docs WHERE number IS NOT NULL AND number<>'' GROUP BY company_id,doc_type,number HAVING COUNT(*)>1").all();
    const overpaid = db.prepare("SELECT company_id,id,total,paid FROM sales_docs WHERE doc_type='invoice' AND paid > total + 0.005").all();
    const unbalanced = db.prepare('SELECT e.company_id,e.id,SUM(l.debit) debit,SUM(l.credit) credit FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id GROUP BY e.id HAVING ABS(SUM(l.debit)-SUM(l.credit))>0.005').all();
    const negativeStock = db.prepare("SELECT company_id,id,quantity FROM items WHERE type='product' AND track_inventory=1 AND COALESCE(allow_negative,0)=0 AND quantity < -0.0001").all();
    const ownChecks = { duplicateNumbers, overpaid, unbalanced, negativeStock };
    let baselineDelta;
    if (options.baseline) {
      const baseline = JSON.parse(readFileSync(options.baseline, 'utf8'));
      if (!Array.isArray(baseline.reconciliation?.checks)) throw new Error('baseline: faltan reconciliation.checks');
      const previous = new Map();
      for (const check of baseline.reconciliation.checks) {
        if (typeof check.id !== 'string' || !Number.isSafeInteger(check.count) || check.count < 0 || previous.has(check.id)) throw new Error('baseline: comprobación inválida');
        previous.set(check.id, check.count);
      }
      baselineDelta = reconciliation.checks.map(({ id, count }) => ({ id, before: previous.get(id) ?? 0, after: count }));
      for (const [id, rows] of Object.entries(ownChecks)) {
        if (!Array.isArray(baseline[id])) throw new Error(`baseline: falta lista ${id}`);
        baselineDelta.push({ id, before: baseline[id].length, after: rows.length });
      }
    }
    const findingsOk = baselineDelta ? baselineDelta.every(({ before, after }) => after <= before) : reconciliation.ok && Object.values(ownChecks).every(a => a.length === 0);
    const ok = integrity.length === 1 && integrity[0].integrity_check === 'ok' && findingsOk && [foreignKeys,missing].every(a => a.length === 0);
    console.log(JSON.stringify({ ok, integrity, foreignKeys, reconciliation, missing, duplicateNumbers, overpaid, unbalanced, negativeStock, ...(baselineDelta ? { baselineDelta } : {}) }, null, 2));
    process.exitCode = ok ? 0 : 1;
  } finally { db.close(); }
} catch(e) { console.log(JSON.stringify({ ok: false, error: e.message })); process.exitCode = 1; }
