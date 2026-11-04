import { createHash } from 'node:crypto';
import { all, db, get } from './db.js';
import { canonical, redact } from './audit-log.js';

const digest = (value) => createHash('sha256').update(canonical(redact(value))).digest('hex');
const fits = (value) => Buffer.byteLength(canonical(redact(value)), 'utf8') <= 30720;

/** Summarize real rows, without rounding or reconstructing accounting entries. */
export function snapshotSummary(value, name = '') {
  const counts = {}, accounts = new Map(), inventory = new Map();
  function visit(node, key = '') {
    if (Array.isArray(node)) {
      counts[key] = (counts[key] || 0) + node.length;
      for (const row of node) visit(row, key);
    } else if (node && typeof node === 'object') {
      if ('account_id' in node && 'debit' in node && 'credit' in node) {
        const total = accounts.get(node.account_id) || { account_id: node.account_id, debit: 0, credit: 0 };
        total.debit += node.debit; total.credit += node.credit;
        accounts.set(node.account_id, total);
      }
      if ('item_id' in node && 'unit_cost' in node && 'quantity' in node) {
        const id = JSON.stringify([node.item_id, node.warehouse_id]);
        const total = inventory.get(id) || { item_id: node.item_id, warehouse_id: node.warehouse_id, quantity: 0, value: 0 };
        total.quantity += node.quantity; total.value += node.quantity * node.unit_cost;
        inventory.set(id, total);
      }
      for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') visit(v, k);
    }
  }
  visit(value, name);
  return { truncated: true, counts,
    totals_by_account: [...accounts.values()].sort((a, b) => a.account_id - b.account_id),
    inventory_totals: [...inventory.values()].sort((a, b) => a.item_id - b.item_id || a.warehouse_id - b.warehouse_id),
    sha256: digest(value) };
}

/** Bound the complete before/after payload, preserving headers whenever possible. */
export function boundedAuditPayload(payload) {
  if (fits(payload)) return payload;
  // Redact first: neither text hashes nor summary hashes may expose secrets.
  const original = redact(payload);
  function texts(value) {
    if (typeof value === 'string' && value.length > 1024)
      return { truncated_text: true, length: value.length, sha256: digest(value), head: value.slice(0, 500) };
    if (Array.isArray(value)) return value.map(texts);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, texts(v)]));
    return value;
  }
  const shortened = texts(original);
  if (fits(shortened)) return shortened;
  const heavy = new Set(['lines', 'journal_lines', 'payment_allocations', 'advance_applications', 'allocations', 'derived', 'inventory_movements', 'bank_transactions', 'removed_remission_movements', 'documents']);
  function summarize(value, source) {
    if (Array.isArray(value)) return value.map((v, i) => summarize(v, source[i]));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) =>
      [k, heavy.has(k) && v && typeof v === 'object' ? snapshotSummary(source[k], k) : summarize(v, source[k])]));
    return value;
  }
  const compact = summarize(shortened, original);
  if (fits(compact)) return compact;
  const header = {};
  for (const key of ['id', 'doc_type', 'number', 'ncf', 'date', 'status', 'total', 'contact_id'])
    if (shortened && Object.hasOwn(shortened, key)) header[key] = shortened[key];
  // Header values from document rows are scalar; artificial payloads may contain arbitrary objects.
  for (const key of Object.keys(header)) if (Buffer.byteLength(canonical(header[key]), 'utf8') > 2048) header[key] = { truncated: true, sha256: digest(original[key]) };
  return { truncated: true, minimal: true, header, sha256: digest(original) };
}

export function entrySnapshot(cid, id) {
  const entry = get('SELECT * FROM journal_entries WHERE company_id=? AND id=?', cid, id);
  if (!entry) return null;
  return { ...entry, journal_lines: all(`SELECT l.* FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
    WHERE e.company_id=? AND e.id=? ORDER BY l.id`, cid, id) };
}

export function derivedSnapshot(cid, refs) {
  const entries = new Map(), movements = new Map(), banks = new Map();
  for (const { refType, refId } of refs) {
    for (const row of all('SELECT * FROM journal_entries WHERE company_id=? AND ref_type=? AND ref_id IS ? ORDER BY id', cid, refType, refId))
      entries.set(row.id, entrySnapshot(cid, row.id));
    for (const row of all('SELECT * FROM inventory_movements WHERE company_id=? AND ref_type=? AND ref_id=? ORDER BY id', cid, refType, refId)) movements.set(row.id, row);
    for (const row of all('SELECT * FROM bank_transactions WHERE company_id=? AND ref_type=? AND ref_id=? ORDER BY id', cid, refType, refId)) banks.set(row.id, row);
  }
  const sorted = (map) => [...map.values()].sort((a, b) => a.id - b.id);
  return { journal_entries: sorted(entries), inventory_movements: sorted(movements), bank_transactions: sorted(banks) };
}

export function docSnapshot(table, id, cid) {
  if (!['sales_docs', 'purchase_docs'].includes(table)) throw new TypeError('Documento no soportado');
  const sales = table === 'sales_docs', lines = sales ? 'sales_doc_lines' : 'purchase_doc_lines', field = sales ? 'sales_doc_id' : 'purchase_doc_id';
  const header = get(`SELECT * FROM ${table} WHERE company_id=? AND id=?`, cid, id);
  if (!header) return null;
  return { ...header,
    lines: all(`SELECT l.* FROM ${lines} l JOIN ${table} d ON d.id=l.doc_id WHERE d.company_id=? AND d.id=? ORDER BY l.id`, cid, id),
    payment_allocations: all(`SELECT a.* FROM payment_allocations a JOIN payments p ON p.id=a.payment_id JOIN ${table} d ON d.id=a.${field}
      WHERE p.company_id=? AND d.company_id=? AND d.id=? ORDER BY a.id`, cid, cid, id),
    advance_applications: all(`SELECT * FROM advance_applications WHERE company_id=? AND ${field}=? ORDER BY id`, cid, id) };
}

export function paymentSnapshot(cid, id) {
  return { ...get('SELECT * FROM payments WHERE company_id=? AND id=?', cid, id),
    payment_allocations: all(`SELECT a.* FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE p.company_id=? AND p.id=? ORDER BY a.id`, cid, id),
    derived: derivedSnapshot(cid, ['payment', 'payment_in', 'payment_out'].map((refType) => ({ refType, refId: id }))) };
}

// Resumen del mayor automático sin cargarlo en memoria: totales en SQL y hash recorriendo las filas una a una.
export function ledgerSnapshotSummary(cid) {
  const counts = get(`SELECT COUNT(DISTINCT e.id) journal_entries, COUNT(l.id) journal_lines FROM journal_entries e
    LEFT JOIN journal_lines l ON l.entry_id=e.id WHERE e.company_id=? AND e.ref_type<>'manual'`, cid);
  const totals_by_account = all(`SELECT l.account_id, SUM(l.debit) debit, SUM(l.credit) credit FROM journal_lines l
    JOIN journal_entries e ON e.id=l.entry_id WHERE e.company_id=? AND e.ref_type<>'manual' GROUP BY l.account_id ORDER BY l.account_id`, cid);
  const hash = createHash('sha256');
  for (const row of db.prepare(`SELECT e.id entry_id, e.ref_type, e.ref_id, e.date, l.id line_id, l.account_id, l.debit, l.credit
    FROM journal_entries e LEFT JOIN journal_lines l ON l.entry_id=e.id WHERE e.company_id=? AND e.ref_type<>'manual'
    ORDER BY e.id, l.id`).iterate(cid)) hash.update(`${canonical(row)}\n`);
  return { truncated: true, counts, totals_by_account, inventory_totals: [], sha256: hash.digest('hex') };
}
