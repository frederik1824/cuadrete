import { NOT_OPENING } from '../lib/opening.js';
import { Router } from 'express';
import { all, get } from '../db.js';
import { h, today, round2 } from '../lib.js';

// Reportes (ventas). Se monta bajo /api/reports desde reports-extra.js; cada ruta responde con un arreglo
// (reportes de tabla) o un objeto. Todas filtran por req.cid (empresa) y no modifican datos.
export const salesReports = Router();

const range = (q) => {
  const now = new Date();
  const from = q.from || new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const to = q.to || today();
  return { from, to };
};
const SALES_TYPES = "('invoice','sales_debit_note','credit_note')";
const SALES_SIGN = "CASE WHEN d.doc_type='credit_note' THEN -1 ELSE 1 END";

salesReports.get('/sales-general', h((req, res) => {
  const { from, to } = range(req.query);
  const params = [req.cid, from, to];
  let filter = '';
  if (req.query.contact_id) { filter += ' AND d.contact_id=?'; params.push(req.query.contact_id); }
  if (req.query.seller) { filter += ' AND d.seller=?'; params.push(req.query.seller); }
  const rows = all(
    `SELECT d.id,d.date,d.doc_type type,d.number,d.number ncf,c.name contact_name,
       c.identification contact_identification,d.seller,ROUND(${SALES_SIGN}*COALESCE(d.subtotal-d.discount,0),2) subtotal,
       ROUND(${SALES_SIGN}*COALESCE(d.tax,0),2) tax,ROUND(${SALES_SIGN}*COALESCE(d.total,0),2) total,
       ROUND(${SALES_SIGN}*COALESCE(d.paid,0),2) paid,
       ROUND(${SALES_SIGN}*COALESCE(d.total-d.paid,0),2) balance
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
     WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN ${SALES_TYPES} AND d.status NOT IN ('void','draft')
       AND d.date BETWEEN ? AND ?${filter} ORDER BY d.date,d.id`,
    ...params,
  ).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
    ['subtotal','tax','total','paid','balance'].includes(key) ? [key, round2(value || 0)] : [key, value])));
  res.json(rows);
}));

salesReports.get('/sales-by-seller', h((req, res) => {
  const { from, to } = range(req.query);
  const rows = all(
    `SELECT COALESCE(NULLIF(d.seller,''),'Sin vendedor') seller,
       COUNT(CASE WHEN d.doc_type='invoice' THEN 1 END) docs,
       ROUND(COALESCE(SUM(${SALES_SIGN}*(COALESCE(d.subtotal,0)-COALESCE(d.discount,0))),0),2) subtotal,
       ROUND(COALESCE(SUM(${SALES_SIGN}*COALESCE(d.tax,0)),0),2) tax,
       ROUND(COALESCE(SUM(${SALES_SIGN}*COALESCE(d.total,0)),0),2) total,
       ROUND(COALESCE(SUM(CASE WHEN d.doc_type='invoice' THEN
         COALESCE((SELECT SUM(a.amount) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
           WHERE a.sales_doc_id=d.id AND p.company_id=d.company_id AND p.direction='in' AND p.status<>'void'),0)
         + COALESCE((SELECT SUM(a.amount) FROM advance_applications a JOIN payments p ON p.id=a.payment_id
           WHERE a.sales_doc_id=d.id AND p.status<>'void'),0) ELSE 0 END),0),2) collected,
       ROUND(CASE WHEN COUNT(CASE WHEN d.doc_type='invoice' THEN 1 END)=0 THEN 0
         ELSE SUM(CASE WHEN d.doc_type='invoice' THEN COALESCE(d.total,0) ELSE 0 END)/
           COUNT(CASE WHEN d.doc_type='invoice' THEN 1 END) END,2) average_ticket
     FROM sales_docs d WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN ${SALES_TYPES}
       AND d.status NOT IN ('void','draft') AND d.date BETWEEN ? AND ?
     GROUP BY COALESCE(NULLIF(d.seller,''),'Sin vendedor') ORDER BY total DESC`,
    req.cid, from, to,
  );
  res.json(rows);
}));

salesReports.get('/sales-by-warehouse', h((req, res) => {
  const { from, to } = range(req.query);
  res.json(all(
    `SELECT COALESCE(w.name,'Sin almacén') warehouse,
       COUNT(DISTINCT d.id) docs,
       ROUND(COALESCE(SUM(${SALES_SIGN}*COALESCE(l.quantity,0)),0),2) units,
       ROUND(COALESCE(SUM(${SALES_SIGN}*COALESCE(l.subtotal,0)),0),2) subtotal,
       ROUND(COALESCE(SUM(${SALES_SIGN}*COALESCE(l.tax_amount,0)),0),2) tax,
       ROUND(COALESCE(SUM(${SALES_SIGN}*COALESCE(l.total,0)),0),2) total
     FROM sales_docs d LEFT JOIN warehouses w ON w.id=d.warehouse_id AND w.company_id=d.company_id
     LEFT JOIN sales_doc_lines l ON l.doc_id=d.id
     WHERE d.${NOT_OPENING} AND d.company_id=? AND d.doc_type IN ${SALES_TYPES} AND d.status NOT IN ('void','draft')
       AND d.date BETWEEN ? AND ? GROUP BY d.warehouse_id ORDER BY total DESC`,
    req.cid, from, to,
  ).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
    ['units','subtotal','tax','total'].includes(key) ? [key, round2(value || 0)] : [key, value]))));
}));

salesReports.get('/customer-statement', h((req, res) => {
  const contactId = Number(req.query.contact_id);
  if (!Number.isInteger(contactId) || contactId < 1) throw Object.assign(new Error('Selecciona un cliente.'), { status: 400 });
  const contact = get('SELECT id,name,identification,email,phone FROM contacts WHERE id=? AND company_id=? AND is_client=1', contactId, req.cid);
  if (!contact) throw Object.assign(new Error('Cliente no encontrado.'), { status: 404 });
  const { from, to } = range(req.query);
  const docs = all(
    `SELECT d.date,d.doc_type kind,d.number,d.id,
       CASE WHEN d.doc_type='credit_note' THEN 0 ELSE ROUND(COALESCE(d.total,0),2) END charge,
       CASE WHEN d.doc_type='credit_note' THEN ROUND(COALESCE(d.total,0),2) ELSE 0 END credit,
       COALESCE(d.notes,'') description
     FROM sales_docs d WHERE d.company_id=? AND d.contact_id=? AND d.doc_type IN ${SALES_TYPES}
       AND d.status NOT IN ('void','draft')`,
    req.cid, contactId,
  );
  const settlements = all(
    `SELECT p.date,'payment' kind,p.number,p.id,0 charge,ROUND(COALESCE(a.amount,0),2) credit,
       COALESCE(a.description,'Pago recibido') description
     FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
     JOIN sales_docs d ON d.id=a.sales_doc_id
     WHERE p.company_id=? AND p.direction='in' AND p.status<>'void' AND d.company_id=? AND d.contact_id=?
       AND d.doc_type IN ('invoice','sales_debit_note') AND d.status NOT IN ('void','draft')`,
    req.cid, req.cid, contactId,
  );
  const advances = all(
    `SELECT a.date,'advance' kind,p.number,p.id,0 charge,ROUND(COALESCE(a.amount,0),2) credit,
       'Aplicación de anticipo' description FROM advance_applications a
     JOIN payments p ON p.id=a.payment_id JOIN sales_docs d ON d.id=a.sales_doc_id
     WHERE a.company_id=? AND p.direction='in' AND p.status<>'void' AND d.company_id=? AND d.contact_id=?
       AND d.doc_type IN ('invoice','sales_debit_note') AND d.status NOT IN ('void','draft')`,
    req.cid, req.cid, contactId,
  );
  const events = [...docs, ...settlements, ...advances].sort((a,b) => a.date.localeCompare(b.date) || a.id-b.id);
  let opening = 0;
  for (const event of events) if (event.date < from) opening += event.charge-event.credit;
  let balance = round2(opening);
  let charges = 0;
  let credits = 0;
  const rows = events.filter((event) => event.date >= from && event.date <= to).map((event) => {
    const charge = round2(event.charge || 0);
    const credit = round2(event.credit || 0);
    charges += charge;
    credits += credit;
    balance = round2(balance + charge - credit);
    return { date:event.date,kind:event.kind,number:event.number,description:event.description,
      charge,credit,balance };
  });
  res.json({ contact, from, to, opening_balance:round2(opening), rows,
    totals:{ charges:round2(charges),credits:round2(credits) }, closing_balance:round2(balance) });
}));
