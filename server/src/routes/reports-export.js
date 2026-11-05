import { NOT_OPENING } from '../lib/opening.js';
import { Router } from 'express';
import { all, get } from '../db.js';
import { h, today, round2 } from '../lib.js';

// Reportes (exportes). Se monta bajo /api/reports desde reports-extra.js; cada ruta responde con un arreglo
// (reportes de tabla) o un objeto. Todas filtran por req.cid (empresa) y no modifican datos.
export const exportReports = Router();
const monthStart = () => {
  const date = new Date();
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString().slice(0, 10);
};

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const csvMoney = (value) => round2(Number(value) || 0).toFixed(2);
const INVOICE_HEADERS = [
  'Número', 'NCF/e-CF', 'Fecha', 'Vencimiento', 'Cliente', 'RNC/Cédula', 'Vendedor',
  'Condición', 'Subtotal', 'Descuento', 'ITBIS', 'Otros impuestos', 'Total',
  'Retenciones', 'Cobrado', 'Saldo', 'Estado', 'Almacén',
];

exportReports.get('/export/invoices', h((req, res) => {
  const from = String(req.query.from || monthStart());
  const to = String(req.query.to || today());
  const status = String(req.query.status || '');
  const contactId = req.query.contact_id ? Number(req.query.contact_id) : null;
  const filters = [`d.${NOT_OPENING}`, "d.company_id=?", "d.doc_type='invoice'", 'd.date BETWEEN ? AND ?'];
  const params = [req.cid, from, to];
  if (status === 'void' || status === 'draft') {
    filters.push('d.status=?');
    params.push(status);
  } else if (status) {
    filters.push('d.status=?');
    params.push(status);
  } else {
    filters.push("d.status NOT IN ('void','draft')");
  }
  if (contactId) {
    filters.push('d.contact_id=?');
    params.push(contactId);
  }
  const rows = all(
    `SELECT d.number, d.date, d.due_date, d.seller, d.payment_method,
       d.subtotal, d.discount, COALESCE(d.itbis,d.tax,0) itbis,
       COALESCE(d.other_tax,0) other_tax, d.total,
       COALESCE((SELECT SUM(r.amount) FROM doc_retentions r WHERE r.doc_kind='sales' AND r.doc_id=d.id),0) retentions,
       d.paid, d.status, c.name contact_name, c.identification,
       COALESCE(w.name,'') warehouse
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     LEFT JOIN warehouses w ON w.id=d.warehouse_id
     WHERE ${filters.join(' AND ')} ORDER BY d.date,d.id`, ...params,
  );
  const output = rows.map((row) => [
    row.number, row.number, row.date, row.due_date, row.contact_name,
    row.identification, row.seller, row.payment_method === 'credit' ? 'Crédito' : 'Contado',
    csvMoney(row.subtotal), csvMoney(row.discount), csvMoney(row.itbis), csvMoney(row.other_tax),
    csvMoney(row.total), csvMoney(row.retentions), csvMoney(row.paid),
    csvMoney(row.total - row.paid), row.status, row.warehouse,
  ]);
  const csv = [INVOICE_HEADERS, ...output].map((row) => row.map(csvCell).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="facturas_${from}_${to}.csv"`);
  res.send(`\uFEFF${csv}`);
}));

exportReports.get('/accountant-summary', h((req, res) => {
  const from = String(req.query.from || monthStart());
  const to = String(req.query.to || today());
  const cid = req.cid;
  const sales = get(
    `SELECT COALESCE(SUM(CASE WHEN doc_type='credit_note' THEN -1 ELSE 1 END * (subtotal-discount)),0) sales_net,
       COALESCE(SUM(CASE WHEN doc_type='credit_note' THEN -1 ELSE 1 END * COALESCE(itbis,tax,0)),0) itbis_charged
     FROM sales_docs WHERE ${NOT_OPENING} AND company_id=? AND doc_type IN ('invoice','credit_note','sales_debit_note')
       AND status NOT IN ('void','draft') AND date BETWEEN ? AND ?`, cid, from, to,
  );
  const salesRetentions = get(
    `SELECT COALESCE(SUM(r.amount),0) v FROM doc_retentions r JOIN sales_docs d ON d.id=r.doc_id
     WHERE r.doc_kind='sales' AND d.company_id=? AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?`,
    cid, from, to,
  ).v;
  const purchases = get(
    `SELECT COALESCE(SUM(CASE WHEN doc_type='debit_note' THEN -1 ELSE 1 END * (subtotal-discount)),0) purchases,
       COALESCE(SUM(CASE WHEN doc_type='debit_note' THEN -1 ELSE 1 END * COALESCE(itbis,tax,0)),0) itbis_paid,
       COALESCE(SUM(COALESCE(itbis_withheld,0)+COALESCE(isr_withheld,0)),0) retentions_made
     FROM purchase_docs WHERE ${NOT_OPENING} AND company_id=? AND doc_type IN ('bill','minor_expense','debit_note')
       AND status<>'void' AND date BETWEEN ? AND ?`, cid, from, to,
  );
  const balances = get(
    `SELECT COALESCE((SELECT SUM(total-paid) FROM sales_docs WHERE company_id=? AND doc_type IN ('invoice','sales_debit_note') AND status='open' AND date BETWEEN ? AND ?),0) receivables,
       COALESCE((SELECT SUM(total-paid) FROM purchase_docs WHERE company_id=? AND doc_type='bill' AND status='open' AND date BETWEEN ? AND ?),0) payables`,
    cid, from, to, cid, from, to,
  );
  const counts = get(
    `SELECT (SELECT COUNT(*) FROM bank_transactions WHERE company_id=? AND reconciled=0 AND date BETWEEN ? AND ?) bank_unreconciled_count,
       (SELECT COUNT(*) FROM sales_docs WHERE company_id=? AND status='draft' AND date BETWEEN ? AND ?) +
       (SELECT COUNT(*) FROM purchase_docs WHERE company_id=? AND status='draft' AND date BETWEEN ? AND ?) drafts_count,
       (SELECT COUNT(*) FROM sales_docs WHERE company_id=? AND status='void' AND date BETWEEN ? AND ?) +
       (SELECT COUNT(*) FROM purchase_docs WHERE company_id=? AND status='void' AND date BETWEEN ? AND ?) voided_count,
       (SELECT COUNT(*) FROM sales_docs d JOIN number_templates n ON n.id=d.template_id WHERE d.company_id=? AND n.is_fiscal=1 AND (d.number IS NULL OR d.number='') AND d.date BETWEEN ? AND ?) +
       (SELECT COUNT(*) FROM purchase_docs d JOIN number_templates n ON n.id=d.template_id WHERE d.company_id=? AND n.is_fiscal=1 AND (d.ncf IS NULL OR d.ncf='') AND d.date BETWEEN ? AND ?) docs_without_ncf_count`,
    ...Array.from({ length: 7 }, () => [cid, from, to]).flat(),
  );
  const period = get(
    'SELECT status FROM closing_periods WHERE company_id=? AND year=? AND month=?',
    cid, Number(from.slice(0, 4)), Number(from.slice(5, 7)),
  );
  res.json({
    period: { from, to }, sales_net: round2(sales.sales_net), itbis_charged: round2(sales.itbis_charged),
    purchases: round2(purchases.purchases), itbis_paid: round2(purchases.itbis_paid),
    retentions_withheld_by_clients: round2(salesRetentions),
    retentions_made: round2(purchases.retentions_made), receivables: round2(balances.receivables),
    payables: round2(balances.payables), ...counts,
    period_closed: period ? period.status === 'closed' : null,
  });
}));
