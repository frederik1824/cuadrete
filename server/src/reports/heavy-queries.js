import { NOT_OPENING } from '../lib/opening.js';
import { round2 } from '../lib/pure.js';

function aging(all, table, docType, cid, t) {
  return all(
    `SELECT d.id, d.number, ${table === 'purchase_docs' ? 'd.ncf,' : ''} d.date, d.due_date, d.total, d.paid,
       ROUND(d.total-d.paid,2) balance, c.name contact_name, c.id contact_id,
       CAST(julianday(?) - julianday(d.due_date) AS INTEGER) days_overdue
     FROM ${table} d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type=? AND d.status='open' ORDER BY c.name, d.due_date`, t, cid, docType);
}

export const idTypeCode = (t) => (t === 'RNC' ? '1' : t === 'Cédula' ? '2' : '3');

/** Código de tipo de retención ISR del formato 606 según el concepto. */
export function isrTypeCode(name) {
  if (!name) return '';
  const n = name.toLowerCase();
  if (n.includes('alquiler')) return '01';
  if (n.includes('honorario')) return '02';
  if (n.includes('presunta')) return '04';
  if (n.includes('otras rentas')) return '03';
  if (n.includes('jurídicas')) return '05';
  if (n.includes('físicas')) return '06';
  if (n.includes('estado')) return '07';
  if (n.includes('juegos')) return '08';
  return '';
}

export function receivablesRows({ iterate, get }, { cid, t, paged, limit, offset }) {
  const total = get("SELECT COUNT(*) count FROM sales_docs WHERE company_id=? AND doc_type IN ('invoice','sales_debit_note') AND status='open'", cid).count;
  // Reporte completo por defecto: no aplicar un tope silencioso.
  const rows = iterate(
    `SELECT d.id, d.number, d.date, d.due_date, d.total, d.paid,
       ROUND(d.total-d.paid,2) balance, c.name contact_name, c.id contact_id,
       CAST(julianday(?) - julianday(d.due_date) AS INTEGER) days_overdue
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type IN ('invoice','sales_debit_note') AND d.status='open'
     ORDER BY c.name, d.due_date${paged ? ' LIMIT ? OFFSET ?' : ''}`, t, cid, ...(paged ? [limit, offset] : []));
  return { rows: (function* () { yield* rows; })(), total };
}

export function payablesRows({ iterate, get }, { cid, t, paged, limit, offset }) {
  const total = get("SELECT COUNT(*) count FROM purchase_docs WHERE company_id=? AND doc_type='bill' AND status='open'", cid).count;
  // Reporte completo por defecto: no aplicar un tope silencioso.
  const rows = paged ? iterate(
    `SELECT d.id, d.number, d.ncf, d.date, d.due_date, d.total, d.paid,
       ROUND(d.total-d.paid,2) balance, c.name contact_name, c.id contact_id,
       CAST(julianday(?) - julianday(d.due_date) AS INTEGER) days_overdue
     FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type='bill' AND d.status='open' ORDER BY c.name, d.due_date LIMIT ? OFFSET ?`, t, cid, limit, offset)
    : aging(iterate, 'purchase_docs', 'bill', cid, t);
  return { rows: (function* () { yield* rows; })(), total };
}

export function dgii_607Rows({ iterate, get }, { cid, from, to }) {
  const rows = iterate(
    `SELECT d.*, c.identification, c.id_type, r.number related_number,
       (SELECT MAX(p.date) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.sales_doc_id=d.id AND p.status<>'void') last_payment
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id LEFT JOIN sales_docs r ON r.id=d.related_id
     WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('draft','void')
       AND d.number IS NOT NULL AND (d.number LIKE 'B%' OR d.number LIKE 'E%') AND d.date BETWEEN ? AND ?
     ORDER BY d.date, d.id`, cid, from, to);
  return { rows: (function* () { for (const d of rows) yield ({
    rnc: (d.identification || '').replace(/\D/g, ''),
    id_type: d.identification ? idTypeCode(d.id_type) : '',
    ncf: d.number,
    ncf_modified: ['credit_note', 'sales_debit_note'].includes(d.doc_type) ? d.related_number : '',
    income_type: d.income_type || '01',
    date: d.date.replace(/-/g, ''),
    withholding_date: '',
    amount: round2(d.subtotal - d.discount),
    itbis: d.itbis ?? d.tax,
    itbis_withheld: d.itbis_withheld || 0,
    isr_withheld: d.isr_withheld || 0,
    isc: d.isc || 0,
    other_tax: d.other_tax || 0,
    tip: d.tip || 0,
    cash: d.payment_method === 'cash' ? d.total : 0,
    credit: d.payment_method === 'credit' ? d.total : 0,
  }); })() };
}

export function dgii_608Rows({ iterate, get }, { cid, from, to }) {
  const rows = iterate(
    `SELECT number ncf, replace(date,'-','') date, void_reason FROM sales_docs
     WHERE ${NOT_OPENING} AND company_id=? AND status='void' AND number IS NOT NULL AND (number LIKE 'B%' OR number LIKE 'E%') AND date BETWEEN ? AND ?
     ORDER BY date, id`, cid, from, to);
  return { rows: (function* () { for (const r of rows) yield { ...r, void_type: '04' }; })() };
}

export function dgii_606Rows({ iterate, get }, { cid, from, to }) {
  const rows = iterate(
    `SELECT d.*, c.identification, c.id_type, r.ncf related_ncf,
       (SELECT COALESCE(SUM(CASE WHEN i.type='service' OR l.category_id IS NOT NULL THEN l.subtotal ELSE 0 END),0)
          FROM purchase_doc_lines l LEFT JOIN items i ON i.id=l.item_id WHERE l.doc_id=d.id) services,
       (SELECT MAX(p.date) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.purchase_doc_id=d.id AND p.status<>'void') last_payment,
       (SELECT name FROM doc_retentions WHERE doc_kind='purchase' AND doc_id=d.id AND type='ISR' LIMIT 1) isr_retention
     FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id LEFT JOIN purchase_docs r ON r.id=d.related_id
     WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN ('bill','debit_note','minor_expense') AND d.status<>'void' AND d.ncf IS NOT NULL AND d.date BETWEEN ? AND ?
     ORDER BY d.date, d.id`, cid, from, to);
  return { rows: (function* () { for (const d of rows) {
    d.isr_type = isrTypeCode(d.isr_retention);
    const base = round2(d.subtotal - d.discount);
    const services = round2(Math.min(d.services, base));
    yield {
      rnc: (d.identification || '').replace(/\D/g, ''),
      id_type: idTypeCode(d.id_type),
      expense_type: d.expense_type || '02',
      ncf: d.ncf,
      ncf_modified: d.doc_type === 'debit_note' ? d.related_ncf || '' : '',
      date: d.date.replace(/-/g, ''),
      payment_date: d.last_payment ? d.last_payment.replace(/-/g, '') : '',
      services,
      goods: round2(base - services),
      total: base,
      itbis: d.itbis ?? d.tax,
      itbis_to_cost: d.itbis_to_cost || 0,
      itbis_withheld: d.itbis_withheld,
      isr_withheld: d.isr_withheld,
      isc: d.isc || 0,
      other_tax: d.other_tax || 0,
      tip: d.tip || 0,
      isr_type: d.isr_type || '',
    };
  } })() };
}

// La vía en línea materializa exactamente los mismos generadores que el worker.
function materialize(query, access, params) {
  const { rows, ...metadata } = query({ ...access, iterate: access.iterate || access.all }, params);
  return { rows: Array.from(rows), ...metadata };
}
export const receivables = (access, params) => materialize(receivablesRows, access, params);
export const payables = (access, params) => materialize(payablesRows, access, params);
export const dgii_606 = (access, params) => materialize(dgii_606Rows, access, params);
export const dgii_607 = (access, params) => materialize(dgii_607Rows, access, params);
export const dgii_608 = (access, params) => materialize(dgii_608Rows, access, params);

export const heavyQueries = Object.freeze({ receivables, payables, 'dgii-606': dgii_606, 'dgii-607': dgii_607, 'dgii-608': dgii_608 });

export const heavyRowQueries = Object.freeze({ receivables: receivablesRows, payables: payablesRows, 'dgii-606': dgii_606Rows, 'dgii-607': dgii_607Rows, 'dgii-608': dgii_608Rows });

export function serializeRows(rows) {
  const parts = [];
  for (const row of rows) parts.push(JSON.stringify(row));
  return '[' + parts.join(',') + ']';
}
