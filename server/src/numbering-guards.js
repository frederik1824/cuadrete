import { NOT_OPENING } from './lib/opening.js';
const INDEXES = [
  {
    index: 'idx_uq_sales_docs_number', table: 'sales_docs', columns: 'company_id, doc_type, number',
    where: `number IS NOT NULL AND number <> '' AND status <> 'void' AND ${NOT_OPENING}`,
    group: 'company_id, doc_type, number',
  },
  {
    index: 'idx_uq_payments_number', table: 'payments', columns: 'company_id, direction, number',
    where: "number IS NOT NULL AND number <> '' AND status <> 'void'",
    group: 'company_id, direction, number',
  },
  {
    index: 'idx_uq_purchase_docs_ncf', table: 'purchase_docs', columns: 'company_id, contact_id, ncf',
    where: "ncf IS NOT NULL AND ncf <> '' AND status <> 'void'",
    group: 'company_id, contact_id, ncf',
  },
];

export async function ensureUniqueNumberingIndexes(database, { log = console } = {}) {
  const result = { created: [], skipped: [], existing: [] };
  for (const spec of INDEXES) {
    let present = database.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(spec.index);
    if (present && spec.table === 'sales_docs' && !present.sql.includes('opening_batch_id')) {
      database.exec(`DROP INDEX ${spec.index}`);
      present = null;
    }
    if (present) {
      result.existing.push(spec.index);
      continue;
    }
    const duplicates = database.prepare(`SELECT COUNT(*) AS count FROM (
      SELECT 1 FROM ${spec.table} WHERE ${spec.where} GROUP BY ${spec.group} HAVING COUNT(*) > 1
    )`).get().count;
    if (duplicates) {
      result.skipped.push({ index: spec.index, duplicates });
      log.warn(`Se omite ${spec.index}: ${duplicates} grupos duplicados.`);
      continue;
    }
    database.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${spec.index} ON ${spec.table}(${spec.columns}) WHERE ${spec.where}`);
    result.created.push(spec.index);
  }
  return result;
}
