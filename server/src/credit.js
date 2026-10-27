import { all, get } from './db.js';
import { round2, today } from './lib.js';

export function creditCheck(companyId, contactId, extraAmount = 0) {
  const contact = get('SELECT id,name,credit_limit,payment_term_days,grace_days,block_on_overdue FROM contacts WHERE id=? AND company_id=?', contactId, companyId);
  if (!contact) return null;
  const date = today();
  const invoices = all(`SELECT id,number,date,due_date,total,paid,(total-paid) balance,
    CAST((julianday(?) - julianday(COALESCE(NULLIF(due_date,''),date))) AS INTEGER) days_overdue
    FROM sales_docs WHERE company_id=? AND contact_id=? AND doc_type IN ('invoice','sales_debit_note')
    AND status IN ('open','partial') ORDER BY COALESCE(NULLIF(due_date,''),date) ASC`, date, companyId, contactId);
  const totalBalance = round2(invoices.reduce((sum, invoice) => sum + Number(invoice.balance || 0), 0));
  const graceDays = Number(contact.grace_days || 0);
  const overdue = invoices.filter((invoice) => Number(invoice.balance) > 0 && invoice.days_overdue > graceDays);
  const overdueBalance = round2(overdue.reduce((sum, invoice) => sum + Number(invoice.balance || 0), 0));
  const creditLimit = Number(contact.credit_limit || 0);
  const exceeded = creditLimit > 0 && round2(totalBalance + Number(extraAmount || 0)) > creditLimit + 0.005;
  const overdueBlocked = Boolean(contact.block_on_overdue) && overdue.length > 0;
  let blockReason = null;
  if (overdueBlocked) blockReason = `Tiene ${overdue.length} factura(s) vencida(s) por RD$ ${overdueBalance.toLocaleString('es-DO', { minimumFractionDigits: 2 })} con más de ${graceDays} día(s) de mora.`;
  else if (exceeded) blockReason = `Ha excedido su límite de crédito de RD$ ${creditLimit.toLocaleString('es-DO', { minimumFractionDigits: 2 })} (Deuda actual con esta venta: RD$ ${round2(totalBalance + Number(extraAmount || 0)).toLocaleString('es-DO', { minimumFractionDigits: 2 })}).`;
  return {
    contact, credit_limit: creditLimit, payment_term_days: Number(contact.payment_term_days || 0), grace_days: graceDays,
    block_on_overdue: Boolean(contact.block_on_overdue), total_balance: totalBalance, overdue_balance: overdueBalance,
    overdue_count: overdue.length, oldest_overdue_days: overdue.length ? Math.max(...overdue.map((invoice) => invoice.days_overdue)) : 0,
    available_credit: creditLimit > 0 ? round2(Math.max(0, creditLimit - totalBalance)) : null,
    is_limit_exceeded: exceeded, is_overdue: overdue.length > 0, is_blocked: overdueBlocked || exceeded,
    block_reason: blockReason, open_invoices: invoices.slice(0, 10),
  };
}
