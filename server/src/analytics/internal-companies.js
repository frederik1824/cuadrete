import { all, get } from '../db.js';

function getPlatformEmails() {
  return String(process.env.PLATFORM_ADMIN_EMAILS || '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

export function isInternalCompany(companyId) {
  const emails = getPlatformEmails();
  if (!emails.length) return false;
  const placeholders = emails.map(() => '?').join(', ');
  return Boolean(get(`SELECT 1 FROM users
    WHERE company_id=? AND lower(email) IN (${placeholders}) LIMIT 1`, companyId, ...emails));
}

export function getInternalCompanyIds() {
  const emails = getPlatformEmails();
  if (!emails.length) return [];
  const placeholders = emails.map(() => '?').join(', ');
  return all(`SELECT DISTINCT company_id FROM users
    WHERE lower(email) IN (${placeholders})`, ...emails).map((row) => row.company_id);
}
