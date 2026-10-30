import { get, insert, run, tx } from './db.js';
import { auditLog } from './audit-log.js';
import { HttpError } from './lib.js';

// Una sola resolución para la bandeja global y la ficha de factura. Nunca registra cobros.
export function reviewPaymentReport(req, reportId, decision, docId) {
  return tx(() => {
    const report = get('SELECT * FROM customer_payment_reports WHERE id=? AND company_id=?', reportId, req.cid);
    if (!report || (docId != null && report.doc_id !== Number(docId))) throw new HttpError(404, 'Reporte no encontrado.');
    const doc = get("SELECT id FROM sales_docs WHERE id=? AND company_id=? AND doc_type='invoice'", report.doc_id, req.cid);
    if (!doc) throw new HttpError(404, 'Reporte no encontrado.');
    if (report.status !== 'pending') throw new HttpError(409, 'El reporte ya fue resuelto.');
    const status = decision === 'accept' ? 'accepted' : 'rejected';
    const reason = status === 'rejected' ? String(req.body?.reason || '').trim() : null;
    if (reason && reason.length > 500) throw new HttpError(400, 'El motivo no debe exceder 500 caracteres.');
    run("UPDATE customer_payment_reports SET status=?, rejection_reason=?, resolved_at=datetime('now'), resolved_by=? WHERE id=? AND company_id=? AND status='pending'", status, reason || null, req.user.id, report.id, req.cid);
    insert('doc_events', { company_id: req.cid, doc_kind: 'sales', doc_id: doc.id, event: `payment_report_${status}`,
      detail: `Reporte de pago #${report.id} ${status === 'accepted' ? 'aceptado' : 'rechazado'}; no se registró un cobro.`, created_by: req.user.id });
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: status, entity: 'customer_payment_report', entityId: report.id,
      before: { status: 'pending' }, after: { status, doc_id: doc.id, rejection_reason: reason || null } });
    return { ok: true, status };
  });
}
