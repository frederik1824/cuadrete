import { Router } from 'express';
import { all, get, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { h, HttpError, round2, today } from '../lib.js';
import { reviewPaymentReport } from '../payment-report-review.js';
import { tenantParent } from '../module-validation.js';

export const paymentReports = Router();

paymentReports.get('/pending-count', h((req, res) => {
  const row = get("SELECT COUNT(*) count FROM customer_payment_reports WHERE company_id=? AND status='pending'", req.cid);
  res.json({ count: Number(row?.count || 0) });
}));

paymentReports.get('/', h((req, res) => {
  if (req.query.doc_id) tenantParent('sales_docs', req.query.doc_id, req.cid);
  if (req.query.contact_id) tenantParent('contacts', req.query.contact_id, req.cid);
  let sql = `
    SELECT pr.id, pr.company_id, pr.doc_id, pr.contact_id, pr.amount, pr.bank_name, pr.reference, pr.date, pr.notes,
           (pr.receipt_img IS NOT NULL) has_receipt, pr.status, pr.rejection_reason, pr.created_at, pr.resolved_at, pr.resolved_by,
           c.name contact_name, c.identification contact_identification, c.phone contact_phone, c.email contact_email,
           d.number doc_number, d.total doc_total, ROUND(d.total - d.paid, 2) doc_balance, d.due_date doc_due_date,
           u.name resolved_by_name
    FROM customer_payment_reports pr
    JOIN contacts c ON c.id = pr.contact_id AND c.company_id = pr.company_id
    JOIN sales_docs d ON d.id = pr.doc_id AND d.company_id = pr.company_id
    LEFT JOIN users u ON u.id = pr.resolved_by AND u.company_id = pr.company_id
    WHERE pr.company_id = ?
  `;
  const params = [req.cid];

  const status = req.query.status;
  if (status && status !== 'all') {
    sql += ' AND pr.status = ?';
    params.push(status);
  }
  if (req.query.doc_id) {
    sql += ' AND pr.doc_id = ?';
    params.push(req.query.doc_id);
  }
  if (req.query.contact_id) {
    sql += ' AND pr.contact_id = ?';
    params.push(req.query.contact_id);
  }
  if (req.query.from) {
    sql += ' AND pr.date >= ?';
    params.push(req.query.from);
  }
  if (req.query.to) {
    sql += ' AND pr.date <= ?';
    params.push(req.query.to);
  }
  if (req.query.q) {
    const q = `%${String(req.query.q).trim()}%`;
    sql += ' AND (c.name LIKE ? OR pr.reference LIKE ? OR pr.bank_name LIKE ? OR d.number LIKE ?)';
    params.push(q, q, q, q);
  }

  sql += " ORDER BY CASE WHEN pr.status='pending' THEN 0 ELSE 1 END, pr.id DESC LIMIT 200";

  const rows = all(sql, ...params);
  const pendingCount = get("SELECT COUNT(*) count FROM customer_payment_reports WHERE company_id=? AND status='pending'", req.cid)?.count || 0;

  res.json({ rows, pending_count: Number(pendingCount) });
}));

paymentReports.get('/:id', h((req, res) => {
  const row = get(`
    SELECT pr.id, pr.company_id, pr.doc_id, pr.contact_id, pr.amount, pr.bank_name, pr.reference, pr.date, pr.notes,
           pr.receipt_img, pr.status, pr.rejection_reason, pr.created_at, pr.resolved_at, pr.resolved_by,
           c.name contact_name, c.identification contact_identification, c.phone contact_phone, c.email contact_email,
           d.number doc_number, d.total doc_total, ROUND(d.total - d.paid, 2) doc_balance, d.due_date doc_due_date,
           u.name resolved_by_name
    FROM customer_payment_reports pr
    JOIN contacts c ON c.id = pr.contact_id AND c.company_id = pr.company_id
    JOIN sales_docs d ON d.id = pr.doc_id AND d.company_id = pr.company_id
    LEFT JOIN users u ON u.id = pr.resolved_by AND u.company_id = pr.company_id
    WHERE pr.id = ? AND pr.company_id = ?
  `, req.params.id, req.cid);

  if (!row) throw new HttpError(404, 'Reporte de pago no encontrado.');
  res.json(row);
}));

// Compatibilidad de URL: ambas vistas usan el mismo servicio de resolución.
paymentReports.post('/:id/approve', h((req, res) => {
  res.json(reviewPaymentReport(req, req.params.id, 'accept'));
}));
paymentReports.post('/:id/reject', h((req, res) => {
  res.json(reviewPaymentReport(req, req.params.id, 'reject'));
}));
