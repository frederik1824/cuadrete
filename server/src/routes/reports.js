import { Router } from 'express';
import { all, get } from '../db.js';
import { h, today, round2, lineTaxes } from '../lib.js';
import { setPageHeaders } from '../pagination.js';
import { recordActivity, touchActivity } from '../analytics/events.js';

export const reports = Router();

reports.use((req, _res, next) => {
  try {
    if (req.method === 'GET' && !['/dashboard', '/summary'].includes(req.path) && Number.isSafeInteger(Number(req.cid))) {
      recordActivity(req.cid, 'first_report', { module: 'reports', userId: req.user?.id || null, dedupeKey: 'milestone:first_report' });
      touchActivity(req.cid, 'reports', { significant: false });
    }
  } catch { console.warn('[analytics] report touch failed'); }
  next();
});

const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10);
const range = (q) => ({
  from: q.from || monthStart(),
  to: q.to || today(),
});

// Signo de ventas netas: facturas suman, notas de crédito restan
const NET_SALES = `CASE WHEN d.doc_type='credit_note' THEN -1 ELSE 1 END`;

reports.get('/dashboard', h((req, res) => {
  const cid = req.cid;
  const t = today();
  const from = monthStart();
  const salesMonth = get(
    `SELECT COALESCE(SUM(${NET_SALES} * (d.subtotal - d.discount)),0) v FROM sales_docs d
     WHERE d.company_id=? AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?`,
    cid, from, t).v;
  const expensesMonth = get(
    `SELECT COALESCE(SUM(subtotal - discount),0) v FROM purchase_docs WHERE company_id=? AND doc_type='bill' AND status<>'void' AND date BETWEEN ? AND ?`,
    cid, from, t).v + get(
    `SELECT COALESCE(SUM(a.amount),0) v FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
     WHERE p.company_id=? AND p.status<>'void' AND a.category_id IS NOT NULL AND p.date BETWEEN ? AND ?`,
    cid, from, t).v;
  const receivable = get(
    `SELECT COALESCE(SUM(total-paid),0) total, COALESCE(SUM(CASE WHEN due_date < ? THEN total-paid ELSE 0 END),0) overdue
     FROM sales_docs WHERE company_id=? AND doc_type IN ('invoice','sales_debit_note') AND status='open'`, t, cid);
  const payable = get(
    `SELECT COALESCE(SUM(total-paid),0) total, COALESCE(SUM(CASE WHEN due_date < ? THEN total-paid ELSE 0 END),0) overdue
     FROM purchase_docs WHERE company_id=? AND doc_type='bill' AND status='open'`, t, cid);
  const banks = all(
    `SELECT b.id, b.name, b.type, b.initial_balance + COALESCE((SELECT SUM(amount) FROM bank_transactions WHERE account_id=b.id),0) balance
     FROM bank_accounts b WHERE b.company_id=? AND b.active=1 ORDER BY b.id`, cid);

  // Últimos 6 meses
  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  const salesByMonth = Object.fromEntries(all(
    `SELECT substr(d.date,1,7) m, SUM(${NET_SALES} * (d.subtotal - d.discount)) v FROM sales_docs d
     WHERE d.company_id=? AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('void','draft') AND d.date >= ? GROUP BY m`,
    cid, months[0] + '-01').map((r) => [r.m, r.v]));
  const expByMonth = Object.fromEntries(all(
    `SELECT m, SUM(v) v FROM (
       SELECT substr(date,1,7) m, subtotal - discount v FROM purchase_docs WHERE company_id=?1 AND doc_type='bill' AND status<>'void' AND date >= ?2
       UNION ALL
       SELECT substr(p.date,1,7) m, a.amount v FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
       WHERE p.company_id=?1 AND p.status<>'void' AND a.category_id IS NOT NULL AND p.date >= ?2
     ) GROUP BY m`, cid, months[0] + '-01').map((r) => [r.m, r.v]));
  const series = months.map((m) => ({ month: m, sales: round2(salesByMonth[m] || 0), expenses: round2(expByMonth[m] || 0) }));

  const topItems = all(
    `SELECT COALESCE(i.name, l.description) name, SUM(l.quantity) qty, SUM(l.subtotal) total FROM sales_doc_lines l
     JOIN sales_docs d ON d.id=l.doc_id LEFT JOIN items i ON i.id=l.item_id
     WHERE d.company_id=? AND d.doc_type='invoice' AND d.status NOT IN ('void','draft') AND d.date >= ?
     GROUP BY COALESCE(l.item_id, l.description) ORDER BY total DESC LIMIT 5`, cid, months[0] + '-01');
  const topClients = all(
    `SELECT c.name, SUM(d.total) total, COUNT(d.id) count FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type='invoice' AND d.status NOT IN ('void','draft') AND d.date >= ?
     GROUP BY c.id ORDER BY total DESC LIMIT 5`, cid, months[0] + '-01');
  const lowStock = all(
    `SELECT id, name, reference, quantity, min_quantity FROM items WHERE company_id=? AND type='product' AND track_inventory=1
     AND active=1 AND min_quantity IS NOT NULL AND quantity <= min_quantity ORDER BY quantity LIMIT 8`, cid);
  const recentInvoices = all(
    `SELECT d.id, d.number, d.date, d.total, d.paid, d.status, d.due_date, c.name contact_name,
       (SELECT COALESCE(SUM(n.total),0) FROM sales_docs n WHERE n.company_id=d.company_id AND n.related_id=d.id AND n.doc_type='credit_note' AND n.status<>'void') credit_total FROM sales_docs d
     JOIN contacts c ON c.id=d.contact_id WHERE d.company_id=? AND d.doc_type='invoice' ORDER BY d.id DESC LIMIT 6`, cid);
  const ncfAlerts = all(
    `SELECT id, name, prefix, next_number, end_number, valid_until FROM number_templates
     WHERE company_id=? AND is_fiscal=1 AND active=1 AND (
       (end_number IS NOT NULL AND end_number - next_number < 50) OR (valid_until IS NOT NULL AND valid_until < date('now','+30 day')))`, cid);

  res.json({
    salesMonth: round2(salesMonth), expensesMonth: round2(expensesMonth), receivable, payable, banks, series,
    topItems, topClients, lowStock, recentInvoices, ncfAlerts,
  });
}));

/** Resumen del negocio por período (estilo tablero): ?from&to */
reports.get('/summary', h((req, res) => {
  const cid = req.cid;
  const t = today();
  const { from, to } = range(req.query);
  const ar = (table, types) => {
    const docTypes = Array.isArray(types) ? types : [types];
    const placeholders = docTypes.map(() => '?').join(',');
    return get(
    `SELECT COALESCE(SUM(total-paid),0) total,
       COALESCE(SUM(CASE WHEN due_date >= ?1 THEN total-paid END),0) current, COUNT(CASE WHEN due_date >= ?1 THEN 1 END) current_n,
       COALESCE(SUM(CASE WHEN due_date < ?1 THEN total-paid END),0) overdue, COUNT(CASE WHEN due_date < ?1 THEN 1 END) overdue_n
     FROM ${table} WHERE company_id=?2 AND doc_type IN (${placeholders}) AND status='open'`, t, cid, ...docTypes);
  };
  const inv = `FROM sales_docs d WHERE d.company_id=? AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?`;
  const taxes = get(`SELECT COALESCE(SUM(${NET_SALES} * d.tax),0) v ${inv} AND d.doc_type IN ('invoice','credit_note','sales_debit_note')`, cid, from, to).v;
  const qty = get(
    `SELECT COALESCE(SUM(${NET_SALES} * l.quantity),0) v FROM sales_doc_lines l JOIN sales_docs d ON d.id=l.doc_id
     WHERE d.company_id=? AND d.status NOT IN ('void','draft') AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.date BETWEEN ? AND ?`, cid, from, to).v;
  const returns = get(`SELECT COALESCE(SUM(d.total),0) v ${inv} AND d.doc_type='credit_note'`, cid, from, to).v;
  const clients = get(`SELECT COUNT(DISTINCT d.contact_id) v ${inv} AND d.doc_type='invoice'`, cid, from, to).v;
  const salesTotal = get(`SELECT COALESCE(SUM(${NET_SALES} * d.total),0) v ${inv} AND d.doc_type IN ('invoice','credit_note','sales_debit_note')`, cid, from, to).v;
  const invoiceCount = get(`SELECT COUNT(*) v ${inv} AND d.doc_type='invoice'`, cid, from, to).v;
  const daily = Object.fromEntries(all(
    `SELECT d.date, SUM(${NET_SALES} * d.total) v ${inv} AND d.doc_type IN ('invoice','credit_note','sales_debit_note') GROUP BY d.date`, cid, from, to)
    .map((r) => [r.date, r.v]));
  const series = [];
  for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z') && series.length < 400; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    series.push({ date: k, total: round2(daily[k] || 0) });
  }
  // Variación vs. período anterior de igual duración
  const days = series.length;
  const pf = new Date(from + 'T00:00:00Z'); pf.setUTCDate(pf.getUTCDate() - days);
  const pt = new Date(from + 'T00:00:00Z'); pt.setUTCDate(pt.getUTCDate() - 1);
  const prev = get(`SELECT COALESCE(SUM(${NET_SALES} * d.total),0) v ${inv} AND d.doc_type IN ('invoice','credit_note','sales_debit_note')`,
    cid, pf.toISOString().slice(0, 10), pt.toISOString().slice(0, 10)).v;
  res.json({
    from, to, receivable: ar('sales_docs', ['invoice', 'sales_debit_note']), payable: ar('purchase_docs', 'bill'),
    taxes: round2(taxes), itemsSold: round2(qty), returns: round2(returns), clients, salesTotal: round2(salesTotal),
    invoiceCount,
    change: prev ? round2(((salesTotal - prev) / prev) * 100) : null, series,
  });
}));

/** Ingresos y egresos de bancos por mes (últimos 6). */
reports.get('/bank-flow', h((req, res) => {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1)).toISOString().slice(0, 10);
  const rows = all(
    `SELECT substr(date,1,7) m, SUM(CASE WHEN amount>0 THEN amount ELSE 0 END) inflow, SUM(CASE WHEN amount<0 THEN -amount ELSE 0 END) outflow
     FROM bank_transactions WHERE company_id=? AND ref_type<>'transfer' AND date >= ? GROUP BY m`, req.cid, start);
  const by = Object.fromEntries(rows.map((r) => [r.m, r]));
  const out = [];
  for (let i = 5; i >= 0; i--) {
    const m = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7);
    out.push({ month: m, inflow: round2(by[m]?.inflow || 0), outflow: round2(by[m]?.outflow || 0) });
  }
  res.json(out);
}));

reports.get('/sales-by-client', h((req, res) => {
  const { from, to } = range(req.query);
  res.json(all(
    `SELECT c.id, c.name, c.identification, COUNT(CASE WHEN d.doc_type='invoice' THEN 1 END) docs,
       SUM(${NET_SALES} * (d.subtotal - d.discount)) subtotal, SUM(${NET_SALES} * d.tax) tax, SUM(${NET_SALES} * d.total) total
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?
     GROUP BY c.id ORDER BY total DESC`, req.cid, from, to));
}));

reports.get('/sales-by-item', h((req, res) => {
  const { from, to } = range(req.query);
  res.json(all(
    `SELECT COALESCE(i.name, l.description) name, i.reference, SUM(${NET_SALES} * l.quantity) qty,
       SUM(${NET_SALES} * l.subtotal) subtotal, SUM(${NET_SALES} * l.tax_amount) tax, SUM(${NET_SALES} * l.total) total,
       SUM(${NET_SALES} * l.quantity * COALESCE(i.cost,0)) cost
     FROM sales_doc_lines l JOIN sales_docs d ON d.id=l.doc_id LEFT JOIN items i ON i.id=l.item_id
     WHERE d.company_id=? AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?
     GROUP BY COALESCE(l.item_id, l.description) ORDER BY subtotal DESC`, req.cid, from, to));
}));

function aging(table, docType, cid) {
  const t = today();
  return all(
    `SELECT d.id, d.number, ${table === 'purchase_docs' ? 'd.ncf,' : ''} d.date, d.due_date, d.total, d.paid,
       ROUND(d.total-d.paid,2) balance, c.name contact_name, c.id contact_id,
       CAST(julianday(?) - julianday(d.due_date) AS INTEGER) days_overdue
     FROM ${table} d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type=? AND d.status='open' ORDER BY c.name, d.due_date`, t, cid, docType);
}

reports.get('/receivables', h((req, res) => {
  const total = get("SELECT COUNT(*) count FROM sales_docs WHERE company_id=? AND doc_type IN ('invoice','sales_debit_note') AND status='open'", req.cid).count;
  const paged = req.query.limit !== undefined;
  const limit = paged ? Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 1)) : null;
  const offset = paged ? Math.max(0, Number.parseInt(req.query.offset, 10) || 0) : 0;
  // Reporte completo por defecto: no aplicar un tope silencioso.
  const rows = all(
    `SELECT d.id, d.number, d.date, d.due_date, d.total, d.paid,
       ROUND(d.total-d.paid,2) balance, c.name contact_name, c.id contact_id,
       CAST(julianday(?) - julianday(d.due_date) AS INTEGER) days_overdue
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type IN ('invoice','sales_debit_note') AND d.status='open'
     ORDER BY c.name, d.due_date${paged ? ' LIMIT ? OFFSET ?' : ''}`, today(), req.cid, ...(paged ? [limit, offset] : []));
  if (paged) setPageHeaders(res, total);
  res.json(rows);
}));
reports.get('/payables', h((req, res) => {
  const total = get("SELECT COUNT(*) count FROM purchase_docs WHERE company_id=? AND doc_type='bill' AND status='open'", req.cid).count;
  const paged = req.query.limit !== undefined;
  const limit = paged ? Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 1)) : null;
  const offset = paged ? Math.max(0, Number.parseInt(req.query.offset, 10) || 0) : 0;
  // Reporte completo por defecto: no aplicar un tope silencioso.
  const rows = paged ? all(
    `SELECT d.id, d.number, d.ncf, d.date, d.due_date, d.total, d.paid,
       ROUND(d.total-d.paid,2) balance, c.name contact_name, c.id contact_id,
       CAST(julianday(?) - julianday(d.due_date) AS INTEGER) days_overdue
     FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.company_id=? AND d.doc_type='bill' AND d.status='open' ORDER BY c.name, d.due_date LIMIT ? OFFSET ?`, today(), req.cid, limit, offset)
    : aging('purchase_docs', 'bill', req.cid);
  if (paged) setPageHeaders(res, total);
  res.json(rows);
}));

reports.get('/income-statement', h((req, res) => {
  const { from, to } = range(req.query);
  const cid = req.cid;
  const income = get(
    `SELECT COALESCE(SUM(${NET_SALES} * (d.subtotal - d.discount)),0) v FROM sales_docs d
     WHERE d.company_id=? AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?`,
    cid, from, to).v;
  const cogs = -get(
    `SELECT COALESCE(SUM(quantity * unit_cost),0) v FROM inventory_movements
     WHERE company_id=? AND ref_type IN ('sale','credit_note') AND date BETWEEN ? AND ?`, cid, from, to).v;
  const expenses = all(
    `SELECT name, SUM(v) total FROM (
       SELECT e.name, l.subtotal v FROM purchase_doc_lines l JOIN purchase_docs d ON d.id=l.doc_id
       JOIN expense_categories e ON e.id=l.category_id
       WHERE d.company_id=?1 AND d.doc_type='bill' AND d.status<>'void' AND d.date BETWEEN ?2 AND ?3
       UNION ALL
       SELECT e.name, -l.subtotal v FROM purchase_doc_lines l JOIN purchase_docs d ON d.id=l.doc_id
       JOIN expense_categories e ON e.id=l.category_id
       WHERE d.company_id=?1 AND d.doc_type='debit_note' AND d.status<>'void' AND d.date BETWEEN ?2 AND ?3
       UNION ALL
       SELECT e.name, a.amount v FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
       JOIN expense_categories e ON e.id=a.category_id
       WHERE p.company_id=?1 AND p.status<>'void' AND p.date BETWEEN ?2 AND ?3
     ) GROUP BY name ORDER BY total DESC`, cid, from, to);
  const totalExpenses = round2(expenses.reduce((s, e) => s + e.total, 0));
  const gross = round2(income - cogs);
  res.json({ from, to, income: round2(income), cogs: round2(cogs), gross, expenses, totalExpenses, net: round2(gross - totalExpenses) });
}));

reports.get('/inventory-value', h((req, res) => {
  const wh = req.query.warehouse_id;
  res.json(all(
    `SELECT i.id, i.name, i.reference, i.unit, i.cost, i.price, c.name category,
       ${wh ? `(SELECT COALESCE(SUM(quantity),0) FROM inventory_movements WHERE company_id=i.company_id AND item_id=i.id AND warehouse_id=?)` : 'i.quantity'} quantity
     FROM items i LEFT JOIN item_categories c ON c.id=i.category_id
     WHERE i.company_id=? AND i.type='product' AND i.track_inventory=1 AND i.has_variants=0 ORDER BY i.name`, ...(wh ? [wh, req.cid] : [req.cid]))
    .map((r) => ({ ...r, value: round2(r.quantity * r.cost) })));
}));

const idTypeCode = (t) => (t === 'RNC' ? '1' : t === 'Cédula' ? '2' : '3');

const FISCAL_606_HEADERS = [
  'RNC o Cedula', 'Tipo Id', 'Tipo Bienes y Servicios', 'NCF', 'NCF Modificado', 'Fecha Comprobante', 'Fecha Pago',
  'Monto Facturado en Servicios', 'Monto Facturado en Bienes', 'Total Monto Facturado', 'ITBIS Facturado', 'ITBIS Retenido',
  'ITBIS Sujeto a Proporcionalidad', 'ITBIS Llevado al Costo', 'ITBIS por Adelantar', 'ITBIS Percibido en Compras',
  'Tipo de Retencion en Renta', 'Monto Retencion Renta', 'ISR Percibido en Compras', 'Forma de Pago',
];
const FISCAL_607_HEADERS = [
  'RNC o Cedula', 'Tipo Identificacion', 'Numero Comprobante Fiscal', 'Numero Comprobante Modificado', 'Tipo de Ingreso',
  'Fecha Comprobante', 'Fecha Retencion', 'Monto Facturado', 'ITBIS Facturado', 'ITBIS Retenido por Terceros',
  'ITBIS Percibido', 'Retencion Renta por Terceros', 'ISR Percibido', 'Impuesto Selectivo al Consumo', 'Otros Impuestos/Tasas',
  'Monto Propina Legal', 'Efectivo', 'Cheque/Transferencia/Deposito', 'Tarjeta Debito/Credito', 'Venta a Crédito',
  'Bonos o Certificados de Regalo', 'Permuta', 'Otras Formas de Venta',
];
const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const csvMoney = (value) => (Number(value) || 0).toFixed(2);
function exportCsv(res, kind, period, headers, rows) {
  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${kind}_${period}.csv"`);
  res.send(`\uFEFF${csv}`);
}
function fiscalPeriod(req) {
  const period = String(req.query.period || '');
  if (!/^\d{6}$/.test(period) || Number(period.slice(4)) < 1 || Number(period.slice(4)) > 12)
    throw Object.assign(new Error('El período debe tener el formato YYYYMM.'), { status: 400 });
  return { period, from: `${period.slice(0, 4)}-${period.slice(4)}-01`, to: `${period.slice(0, 4)}-${period.slice(4)}-31` };
}

reports.get('/fiscal/606/export', h((req, res) => {
  const { period, from, to } = fiscalPeriod(req);
  const docs = all(
    `SELECT d.*, c.identification, c.id_type, r.ncf related_ncf,
       (SELECT COALESCE(SUM(CASE WHEN i.type='service' OR l.category_id IS NOT NULL THEN l.subtotal ELSE 0 END),0)
          FROM purchase_doc_lines l LEFT JOIN items i ON i.id=l.item_id WHERE l.doc_id=d.id) services,
       (SELECT MAX(p.date) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.purchase_doc_id=d.id AND p.status<>'void') last_payment,
       (SELECT name FROM doc_retentions WHERE doc_kind='purchase' AND doc_id=d.id AND type='ISR' LIMIT 1) isr_retention
     FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id LEFT JOIN purchase_docs r ON r.id=d.related_id
     WHERE d.company_id=? AND d.doc_type IN ('bill','minor_expense') AND d.status<>'void' AND d.ncf IS NOT NULL AND d.date BETWEEN ? AND ?
     ORDER BY d.date, d.id`, req.cid, from, to);
  const rows = docs.map((d) => {
    const total = round2(d.subtotal - d.discount);
    const services = round2(Math.min(d.services, total));
    const itbis = d.itbis ?? d.tax;
    return [
      (d.identification || '').replace(/\D/g, ''), idTypeCode(d.id_type), d.expense_type || '02', d.ncf,
      d.doc_type === 'debit_note' ? d.related_ncf || '' : '', d.date.replace(/-/g, ''), d.last_payment ? d.last_payment.replace(/-/g, '') : '',
      csvMoney(services), csvMoney(total - services), csvMoney(total), csvMoney(itbis), csvMoney(d.itbis_withheld), '0.00',
      csvMoney(d.itbis_to_cost || 0), csvMoney(Math.max(0, itbis - (d.itbis_to_cost || 0))), '0.00', isrTypeCode(d.isr_retention),
      csvMoney(d.isr_withheld), '0.00', d.payment_method || '',
    ];
  });
  exportCsv(res, '606', period, FISCAL_606_HEADERS, rows);
}));

reports.get('/fiscal/607/export', h((req, res) => {
  const { period, from, to } = fiscalPeriod(req);
  const docs = all(
    `SELECT d.*, c.identification, c.id_type, r.number related_number FROM sales_docs d
     JOIN contacts c ON c.id=d.contact_id LEFT JOIN sales_docs r ON r.id=d.related_id
     WHERE d.company_id=? AND d.doc_type='invoice' AND d.status NOT IN ('draft','void') AND d.number IS NOT NULL
       AND (d.number LIKE 'B%' OR d.number LIKE 'E%') AND d.date BETWEEN ? AND ? ORDER BY d.date, d.id`, req.cid, from, to);
  const rows = docs.map((d) => {
    const method = d.payment_method || 'credit';
    const amount = round2(d.subtotal - d.discount);
    return [
      (d.identification || '').replace(/\D/g, ''), idTypeCode(d.id_type), d.number, '', d.income_type || '01',
      d.date.replace(/-/g, ''), d.itbis_withheld || d.isr_withheld ? d.date.replace(/-/g, '') : '', csvMoney(amount), csvMoney(d.itbis ?? d.tax),
      csvMoney(d.itbis_withheld || 0), '0.00', '0.00', csvMoney(d.isr_withheld || 0), csvMoney(d.isc || 0), csvMoney(d.other_tax || 0),
      csvMoney(d.tip || 0), csvMoney(method === 'cash' ? d.total : 0), csvMoney(['check', 'transfer'].includes(method) ? d.total : 0),
      csvMoney(method === 'card' ? d.total : 0), csvMoney(method === 'credit' ? d.total : 0), '0.00', '0.00', '0.00',
    ];
  });
  exportCsv(res, '607', period, FISCAL_607_HEADERS, rows);
}));

/** Formato 607 - Ventas de bienes y servicios (DGII). */
reports.get('/dgii-607', h((req, res) => {
  const { from, to } = range(req.query);
  const rows = all(
    `SELECT d.*, c.identification, c.id_type, r.number related_number,
       (SELECT MAX(p.date) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.sales_doc_id=d.id AND p.status<>'void') last_payment
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id LEFT JOIN sales_docs r ON r.id=d.related_id
     WHERE d.company_id=? AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('draft','void')
       AND d.number IS NOT NULL AND (d.number LIKE 'B%' OR d.number LIKE 'E%') AND d.date BETWEEN ? AND ?
     ORDER BY d.date, d.id`, req.cid, from, to);
  res.json(rows.map((d) => ({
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
  })));
}));

/** Formato 608 - Comprobantes anulados (DGII). */
reports.get('/dgii-608', h((req, res) => {
  const { from, to } = range(req.query);
  res.json(all(
    `SELECT number ncf, replace(date,'-','') date, void_reason FROM sales_docs
     WHERE company_id=? AND status='void' AND number IS NOT NULL AND (number LIKE 'B%' OR number LIKE 'E%') AND date BETWEEN ? AND ?
     ORDER BY date, id`, req.cid, from, to).map((r) => ({ ...r, void_type: '04' })));
}));

/** Formato 606 - Compras de bienes y servicios (DGII). */
reports.get('/dgii-606', h((req, res) => {
  const { from, to } = range(req.query);
  const rows = all(
    `SELECT d.*, c.identification, c.id_type, r.ncf related_ncf,
       (SELECT COALESCE(SUM(CASE WHEN i.type='service' OR l.category_id IS NOT NULL THEN l.subtotal ELSE 0 END),0)
          FROM purchase_doc_lines l LEFT JOIN items i ON i.id=l.item_id WHERE l.doc_id=d.id) services,
       (SELECT MAX(p.date) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.purchase_doc_id=d.id AND p.status<>'void') last_payment,
       (SELECT name FROM doc_retentions WHERE doc_kind='purchase' AND doc_id=d.id AND type='ISR' LIMIT 1) isr_retention
     FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id LEFT JOIN purchase_docs r ON r.id=d.related_id
     WHERE d.company_id=? AND d.doc_type IN ('bill','debit_note','minor_expense') AND d.status<>'void' AND d.ncf IS NOT NULL AND d.date BETWEEN ? AND ?
     ORDER BY d.date, d.id`, req.cid, from, to);
  res.json(rows.map((d) => {
    d.isr_type = isrTypeCode(d.isr_retention);
    const base = round2(d.subtotal - d.discount);
    const services = round2(Math.min(d.services, base));
    return {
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
  }));
}));

/** Resumen de ITBIS (base para el IT-1). */
reports.get('/itbis', h((req, res) => {
  const { from, to } = range(req.query);
  const sold = get(
    `SELECT COALESCE(SUM(${NET_SALES} * d.tax),0) v, COALESCE(SUM(${NET_SALES} * (d.subtotal - d.discount)),0) base FROM sales_docs d
     WHERE d.company_id=? AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?`,
    req.cid, from, to);
  const bought = get(
    `SELECT COALESCE(SUM(CASE WHEN doc_type='debit_note' THEN -tax ELSE tax END),0) v,
       COALESCE(SUM(CASE WHEN doc_type='debit_note' THEN -(subtotal-discount) ELSE subtotal-discount END),0) base,
       COALESCE(SUM(itbis_withheld),0) withheld
     FROM purchase_docs WHERE company_id=? AND doc_type IN ('bill','debit_note','minor_expense') AND status<>'void' AND date BETWEEN ? AND ?`,
    req.cid, from, to);
  res.json({
    from, to,
    sales_base: round2(sold.base), itbis_charged: round2(sold.v),
    purchases_base: round2(bought.base), itbis_paid: round2(bought.v), itbis_withheld: round2(bought.withheld),
    itbis_payable: round2(sold.v - bought.v),
  });
}));


// ======================= Reportes fiscales (v0.4) =======================

/** Código de tipo de retención ISR del formato 606 según el concepto. */
function isrTypeCode(name) {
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

const SIGN_S = `CASE WHEN d.doc_type='credit_note' THEN -1 ELSE 1 END`;
const SIGN_P = `CASE WHEN d.doc_type='debit_note' THEN -1 ELSE 1 END`;

/** Desglose de impuestos por línea a partir del JSON de impuestos. */
function taxLines(cid, side, from, to) {
  const sql = side === 'sales'
    ? `SELECT d.id doc_id, d.doc_type, d.number, d.date, c.name contact_name, ${SIGN_S} sign, l.subtotal, l.taxes, l.tax_id, l.tax_rate, l.tax_amount
       FROM sales_doc_lines l JOIN sales_docs d ON d.id=l.doc_id JOIN contacts c ON c.id=d.contact_id
       WHERE d.company_id=? AND d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?`
    : `SELECT d.id doc_id, d.doc_type, COALESCE(d.ncf, d.number) number, d.date, c.name contact_name, ${SIGN_P} sign, l.subtotal, l.taxes, l.tax_id, l.tax_rate, l.tax_amount
       FROM purchase_doc_lines l JOIN purchase_docs d ON d.id=l.doc_id JOIN contacts c ON c.id=d.contact_id
       WHERE d.company_id=? AND d.doc_type IN ('bill','debit_note','minor_expense') AND d.status<>'void' AND d.date BETWEEN ? AND ?`;
  const out = [];
  for (const l of all(sql + ' ORDER BY d.date, d.id', cid, from, to)) {
    const taxes = lineTaxes(l);
    if (!taxes.length) out.push({ ...l, tax_name: 'Sin impuesto', tax_type: 'Exento', rate: 0, base: l.sign * l.subtotal, amount: 0 });
    for (const t of taxes) {
      const tax = t.tax_id ? get('SELECT name, type FROM taxes WHERE id=?', t.tax_id) : null;
      out.push({ ...l, tax_name: t.name || tax?.name || 'ITBIS', tax_type: t.type || tax?.type || 'ITBIS', rate: t.rate, creditable: t.creditable ?? 1,
        base: round2(l.sign * l.subtotal), amount: round2(l.sign * t.amount) });
    }
  }
  return out;
}

reports.get('/taxes-detail', h((req, res) => {
  const { from, to } = range(req.query);
  const side = req.query.side === 'purchases' ? 'purchases' : 'sales';
  res.json(taxLines(req.cid, side, from, to).map(({ taxes, ...r }) => ({ ...r, date: r.date })));
}));

reports.get('/taxes-retentions', h((req, res) => {
  const { from, to } = range(req.query);
  const group = (rows) => {
    const g = {};
    for (const r of rows) {
      const k = `${r.tax_name}|${r.rate}`;
      g[k] ||= { name: r.tax_name, type: r.tax_type, rate: r.rate, base: 0, amount: 0 };
      g[k].base += r.base; g[k].amount += r.amount;
    }
    return Object.values(g).map((x) => ({ ...x, base: round2(x.base), amount: round2(x.amount) }));
  };
  const ret = (kind, table, types) => all(
    `SELECT r.name, r.type, r.percentage, SUM(r.base) base, SUM(r.amount) amount, COUNT(*) docs FROM doc_retentions r
     JOIN ${table} d ON d.id=r.doc_id WHERE r.doc_kind=? AND d.company_id=? AND d.status<>'void' AND d.doc_type IN (${types}) AND d.date BETWEEN ? AND ?
     GROUP BY r.name, r.type, r.percentage ORDER BY r.type DESC, r.name`, kind, req.cid, from, to)
    .map((r) => ({ ...r, base: round2(r.base), amount: round2(r.amount) }));
  res.json({
    from, to,
    sales: group(taxLines(req.cid, 'sales', from, to)),
    purchases: group(taxLines(req.cid, 'purchases', from, to)),
    retentions_by_clients: ret('sales', 'sales_docs', "'invoice'"),
    retentions_made: ret('purchase', 'purchase_docs', "'bill','minor_expense'"),
  });
}));

/** IT-1: declaración jurada del ITBIS (resumen y anexo A). */
reports.get('/it1', h((req, res) => {
  const { from, to } = range(req.query);
  const s = taxLines(req.cid, 'sales', from, to);
  const p = taxLines(req.cid, 'purchases', from, to);
  const sum = (rows, f) => round2(rows.filter(f).reduce((x, r) => x + r.amount, 0));
  const base = (rows, f) => round2(rows.filter(f).reduce((x, r) => x + r.base, 0));
  // Cada línea aparece una vez por impuesto: para bases de ventas usamos solo filas ITBIS/Exento/No facturable/sin impuesto
  const vat = (r) => ['ITBIS', 'Exento', 'No facturable'].includes(r.tax_type);
  const sales = {
    total: round2(base(s, vat)),
    exempt: base(s, (r) => r.tax_type === 'Exento' || r.tax_type === 'No facturable'),
    taxed18: base(s, (r) => r.tax_type === 'ITBIS' && r.rate === 18),
    taxed16: base(s, (r) => r.tax_type === 'ITBIS' && r.rate === 16),
    taxed0: base(s, (r) => r.tax_type === 'ITBIS' && r.rate === 0),
    itbis18: sum(s, (r) => r.tax_type === 'ITBIS' && r.rate === 18),
    itbis16: sum(s, (r) => r.tax_type === 'ITBIS' && r.rate === 16),
  };
  const itbisCharged = round2(sales.itbis18 + sales.itbis16);
  const itbisPaid = sum(p, (r) => r.tax_type === 'ITBIS' && r.creditable);
  const withheldByClients = get(
    `SELECT COALESCE(SUM(itbis_withheld),0) v FROM sales_docs WHERE company_id=? AND doc_type='invoice' AND status NOT IN ('void','draft') AND date BETWEEN ? AND ?`,
    req.cid, from, to).v;
  const withheldMade = get(
    `SELECT COALESCE(SUM(itbis_withheld),0) v FROM purchase_docs WHERE company_id=? AND doc_type IN ('bill','minor_expense') AND status<>'void' AND date BETWEEN ? AND ?`,
    req.cid, from, to).v;
  const balance = round2(itbisCharged - itbisPaid - withheldByClients);
  res.json({
    from, to, sales, itbis_charged: itbisCharged, itbis_paid: itbisPaid,
    itbis_withheld_by_clients: round2(withheldByClients), itbis_withheld_made: round2(withheldMade),
    balance, to_pay: round2(Math.max(0, balance) + withheldMade), credit: round2(Math.max(0, -balance)),
    purchases_base: base(p, (r) => r.tax_type === 'ITBIS'),
  });
}));

/** IR-17: retenciones de ISR (y retenciones de ITBIS) practicadas a terceros. */
reports.get('/ir17', h((req, res) => {
  const { from, to } = range(req.query);
  const rows = all(
    `SELECT r.name, r.type, r.percentage, SUM(r.base) base, SUM(r.amount) amount, COUNT(DISTINCT d.contact_id) providers, COUNT(*) docs
     FROM doc_retentions r JOIN purchase_docs d ON d.id=r.doc_id
     WHERE r.doc_kind='purchase' AND d.company_id=? AND d.status<>'void' AND d.date BETWEEN ? AND ?
     GROUP BY r.name, r.type, r.percentage ORDER BY r.type DESC, r.name`, req.cid, from, to)
    .map((r) => ({ ...r, base: round2(r.base), amount: round2(r.amount) }));
  // Retenciones manuales (sin concepto)
  const manual = get(
    `SELECT COALESCE(SUM(d.isr_withheld),0) isr, COALESCE(SUM(d.itbis_withheld),0) itbis FROM purchase_docs d
     WHERE d.company_id=? AND d.status<>'void' AND d.date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM doc_retentions r WHERE r.doc_kind='purchase' AND r.doc_id=d.id)`,
    req.cid, from, to);
  if (manual.isr) rows.push({ name: 'Otras retenciones de ISR (sin concepto)', type: 'ISR', percentage: null, base: null, amount: round2(manual.isr) });
  if (manual.itbis) rows.push({ name: 'Retenciones de ITBIS (sin concepto)', type: 'ITBIS', percentage: null, base: null, amount: round2(manual.itbis) });
  res.json({ from, to, rows, isr_total: round2(rows.filter((r) => r.type === 'ISR').reduce((s, r) => s + r.amount, 0)),
    itbis_total: round2(rows.filter((r) => r.type === 'ITBIS').reduce((s, r) => s + r.amount, 0)) });
}));

/** Cartas de retención por proveedor. */
reports.get('/retention-letters', h((req, res) => {
  const { from, to } = range(req.query);
  const rows = all(
    `SELECT d.contact_id, c.name, c.identification, c.id_type, COALESCE(d.ncf, d.number) ncf, d.date, r.name retention, r.type, r.percentage, r.base, r.amount
     FROM doc_retentions r JOIN purchase_docs d ON d.id=r.doc_id JOIN contacts c ON c.id=d.contact_id
     WHERE r.doc_kind='purchase' AND d.company_id=? AND d.status<>'void' AND d.date BETWEEN ? AND ? ${req.query.contact_id ? 'AND d.contact_id=?' : ''}
     ORDER BY c.name, d.date`, ...[req.cid, from, to, req.query.contact_id].filter(Boolean));
  const by = {};
  for (const r of rows) {
    by[r.contact_id] ||= { contact_id: r.contact_id, name: r.name, identification: r.identification, id_type: r.id_type, items: [], total: 0 };
    by[r.contact_id].items.push(r); by[r.contact_id].total = round2(by[r.contact_id].total + r.amount);
  }
  res.json({ from, to, providers: Object.values(by) });
}));
