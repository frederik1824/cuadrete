import { NOT_OPENING } from '../lib/opening.js';
import { Router } from 'express';
import { all, get } from '../db.js';
import { h, today, round2 } from '../lib.js';

// Reportes (administrativos). Se monta bajo /api/reports desde reports-extra.js; cada ruta responde con un arreglo
// (reportes de tabla) o un objeto. Todas filtran por req.cid (empresa) y no modifican datos.
export const adminReports = Router();

const monthStart = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString().slice(0, 10);
const range = (query) => ({ from: query.from || monthStart(), to: query.to || today() });
const NET_SALES = `CASE WHEN d.doc_type='credit_note' THEN -1 ELSE 1 END`;
const SALES_TYPES = "'invoice','credit_note','sales_debit_note'";
const PURCHASE_TYPES = "'bill','minor_expense','debit_note'";
const monthKey = (date) => date.toISOString().slice(0, 7);

function monthsBetween(from, to) {
  const months = [];
  const cursor = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  const end = new Date(`${to.slice(0, 7)}-01T00:00:00Z`);
  while (cursor <= end && months.length < 240) {
    months.push(monthKey(cursor));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

function incomePurchaseRows(cid, from, to) {
  const rows = all(
    `SELECT period, SUM(sales) sales, SUM(purchases) purchases FROM (
       SELECT substr(d.date,1,7) period, ${NET_SALES} * (d.subtotal-d.discount) sales, 0 purchases
       FROM sales_docs d WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN (${SALES_TYPES})
         AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?
       UNION ALL
       SELECT substr(d.date,1,7), 0, CASE WHEN d.doc_type='debit_note' THEN -1 ELSE 1 END * (d.subtotal-d.discount)
       FROM purchase_docs d WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN (${PURCHASE_TYPES})
         AND d.status<>'void' AND d.date BETWEEN ? AND ?
     ) GROUP BY period`, cid, from, to, cid, from, to);
  return Object.fromEntries(rows.map((r) => [r.period, r]));
}

adminReports.get('/income-vs-purchases', h((req, res) => {
  const { from, to } = range(req.query);
  const byMonth = incomePurchaseRows(req.cid, from, to);
  res.json(monthsBetween(from, to).map((period) => {
    const row = byMonth[period] || {};
    const sales = round2(row.sales || 0);
    const purchases = round2(row.purchases || 0);
    return { period, sales, purchases, difference: round2(sales - purchases) };
  }));
}));

adminReports.get('/transactions', h((req, res) => {
  const { from, to } = range(req.query);
  const typeFilter = String(req.query.type || '');
  const rows = all(
    `SELECT date, type, label, number, contact_name, amount, status FROM (
       SELECT d.date, d.doc_type type, CASE d.doc_type WHEN 'invoice' THEN 'Factura de venta' WHEN 'credit_note' THEN 'Nota de crédito' ELSE 'Nota de débito de venta' END label,
         d.number, c.name contact_name, CASE WHEN d.doc_type='credit_note' THEN -1 ELSE 1 END*(d.subtotal-d.discount) amount,
         d.status, d.id sort_id FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
       WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN (${SALES_TYPES}) AND d.date BETWEEN ? AND ?
       UNION ALL
       SELECT d.date, CASE d.doc_type WHEN 'debit_note' THEN 'purchase_debit_note' ELSE d.doc_type END,
         CASE d.doc_type WHEN 'bill' THEN 'Factura de compra' WHEN 'minor_expense' THEN 'Gasto menor' ELSE 'Nota de crédito de proveedor' END,
         d.number, c.name, CASE WHEN d.doc_type='debit_note' THEN -1 ELSE 1 END*(d.subtotal-d.discount), d.status, d.id
       FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id
       WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN (${PURCHASE_TYPES}) AND d.date BETWEEN ? AND ?
       UNION ALL
       SELECT p.date, CASE p.direction WHEN 'in' THEN 'payment_in' ELSE 'payment_out' END,
         CASE p.direction WHEN 'in' THEN 'Cobro recibido' ELSE 'Pago realizado' END, p.number,
         COALESCE(c.name,'—'), CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END,
         CASE WHEN p.status='void' THEN 'void' ELSE p.status END, p.id
       FROM payments p LEFT JOIN contacts c ON c.id=p.contact_id
       WHERE p.company_id=? AND p.date BETWEEN ? AND ?
     ) WHERE (?='' OR type=?) ORDER BY date, sort_id`,
    req.cid, from, to, req.cid, from, to, req.cid, from, to, typeFilter, typeFilter);
  res.json(rows.map((row) => ({ ...row, amount: round2(row.amount), status: row.status === 'void' ? 'void' : row.status })));
}));

adminReports.get('/purchases-general', h((req, res) => {
  const { from, to } = range(req.query);
  const contactId = req.query.contact_id || null;
  const rows = all(
    `SELECT d.id, d.date, d.doc_type type, d.number, d.ncf, c.name contact_name,
       c.identification contact_identification,
       CASE WHEN d.doc_type='debit_note' THEN -1 ELSE 1 END*(d.subtotal-d.discount) subtotal,
       CASE WHEN d.doc_type='debit_note' THEN -1 ELSE 1 END*d.tax tax,
       CASE WHEN d.doc_type='debit_note' THEN -1 ELSE 1 END*d.total total,
       CASE WHEN d.doc_type='debit_note' THEN -1 ELSE 1 END*d.paid paid,
       CASE WHEN d.doc_type='debit_note' THEN -1 ELSE 1 END*(d.total-d.paid) balance
     FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN (${PURCHASE_TYPES}) AND d.status<>'void'
       AND d.date BETWEEN ? AND ? AND (? IS NULL OR d.contact_id=?) ORDER BY d.date, d.id`,
    req.cid, from, to, contactId, contactId);
  res.json(rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
    ['subtotal', 'tax', 'total', 'paid', 'balance'].includes(key) ? [key, round2(value || 0)] : [key, value]))));
}));

adminReports.get('/annual', h((req, res) => {
  const year = /^\d{4}$/.test(String(req.query.year || '')) ? String(req.query.year) : today().slice(0, 4);
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const byMonth = incomePurchaseRows(req.cid, from, to);
  const salesTax = Object.fromEntries(all(
    `SELECT substr(date,1,7) period, SUM(${NET_SALES}*tax) amount FROM sales_docs d
     WHERE ${NOT_OPENING} AND company_id=? AND doc_type IN (${SALES_TYPES}) AND status NOT IN ('void','draft') AND date BETWEEN ? AND ? GROUP BY period`,
    req.cid, from, to).map((r) => [r.period, r.amount]));
  const purchaseTax = Object.fromEntries(all(
    `SELECT substr(date,1,7) period, SUM(CASE WHEN doc_type='debit_note' THEN -tax ELSE tax END) amount FROM purchase_docs
     WHERE ${NOT_OPENING} AND company_id=? AND doc_type IN (${PURCHASE_TYPES}) AND status<>'void' AND date BETWEEN ? AND ? GROUP BY period`,
    req.cid, from, to).map((r) => [r.period, r.amount]));
  const paymentRows = all(
    `SELECT substr(date,1,7) period, direction, SUM(amount) amount FROM payments
     WHERE company_id=? AND status<>'void' AND date BETWEEN ? AND ? GROUP BY period, direction`, req.cid, from, to);
  const payments = Object.fromEntries(paymentRows.map((r) => [`${r.period}-${r.direction}`, r.amount]));
  const rows = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const period = `${year}-${String(month).padStart(2, '0')}`;
    const source = byMonth[period] || {};
    const sales = round2(source.sales || 0);
    const purchases = round2(source.purchases || 0);
    return { month, label: period, sales, purchases, itbis_sales: round2(salesTax[period] || 0),
      itbis_purchases: round2(purchaseTax[period] || 0), collected: round2(payments[`${period}-in`] || 0),
      paid: round2(payments[`${period}-out`] || 0), result: round2(sales - purchases) };
  });
  const keys = ['sales', 'purchases', 'itbis_sales', 'itbis_purchases', 'collected', 'paid', 'result'];
  const totals = Object.fromEntries(keys.map((key) => [key, round2(rows.reduce((sum, row) => sum + row[key], 0))]));
  res.json({ year: Number(year), rows, totals });
}));
