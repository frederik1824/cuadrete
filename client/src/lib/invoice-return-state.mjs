export function invoiceReturnState({ status, total, credited, type = 'invoice' }) {
  const credit = Number(credited) || 0;
  if (type !== 'invoice' || status === 'void' || status === 'draft' || credit <= 0.004) return 'none';
  return credit >= Number(total) - 0.005 ? 'full' : 'partial';
}
