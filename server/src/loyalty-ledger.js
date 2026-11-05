import { NOT_OPENING } from './lib/opening.js';
import { get, all, insert, run } from './db.js';
import { auditLog } from './audit-log.js';
import { HttpError, round2, today } from './lib.js';
import { boundedNumber } from './module-validation.js';

// Se llama dentro de la transacción de factura. El saldo por documento evita duplicar
// acumulaciones y revierte puntos en ediciones, notas de crédito y anulaciones.
export function syncInvoicePoints(cid, docId, userId) {
  const doc = get(`SELECT * FROM sales_docs WHERE ${NOT_OPENING} AND id=? AND company_id=? AND doc_type='invoice'`, docId, cid);
  if (!doc) return;
  const cfg = get('SELECT * FROM loyalty_settings WHERE company_id=?', cid);
  const prior = all("SELECT contact_id, SUM(points) points FROM loyalty_transactions WHERE company_id=? AND doc_id=? AND (type='earned' OR notes='Recalculo de puntos de factura') GROUP BY contact_id", cid, docId);
  const credits = get(`SELECT COALESCE(SUM(total),0) total FROM sales_docs WHERE ${NOT_OPENING} AND company_id=? AND related_id=? AND doc_type='credit_note' AND status NOT IN ('void','draft')`, cid, docId).total;
  const desired = cfg?.enabled && !['void', 'draft'].includes(doc.status)
    ? boundedNumber(Math.floor(round2(Math.max(0, doc.total - credits)) / cfg.points_per_amount), 'Puntos acumulados') : 0;
  for (const contactId of new Set([...prior.map((p) => p.contact_id), doc.contact_id])) {
    const previous = round2(prior.find((p) => p.contact_id === contactId)?.points || 0);
    const delta = round2((contactId === doc.contact_id ? desired : 0) - previous);
    if (!delta) continue;
    const contact = get('SELECT loyalty_points FROM contacts WHERE id=? AND company_id=?', contactId, cid);
    const balance = round2(contact.loyalty_points + delta);
    if (balance < 0) throw new HttpError(409, 'Los puntos de esta factura ya fueron canjeados. Regulariza los puntos antes de modificarla.');
    boundedNumber(balance, 'Saldo de puntos');
    const value = boundedNumber(round2(Math.abs(delta) * (cfg?.point_value || 1)), 'Valor de puntos');
    run('UPDATE contacts SET loyalty_points=? WHERE id=? AND company_id=?', balance, contactId, cid);
    insert('loyalty_transactions', { company_id: cid, contact_id: contactId, doc_id: docId,
      type: delta > 0 ? 'earned' : 'adjusted', points: delta, amount_equivalent: value,
      notes: 'Recalculo de puntos de factura', date: today() });
    auditLog(cid, { userId, action: 'loyalty_accrual', entity: 'sales_doc', entityId: docId, after: { points: delta, balance } });
  }
}
