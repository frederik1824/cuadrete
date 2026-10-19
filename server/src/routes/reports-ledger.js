import { Router } from 'express';
import { all, get } from '../db.js';
import { h, today, round2 } from '../lib.js';

// Reportes (contables). Se monta bajo /api/reports desde reports-extra.js; cada ruta responde con un arreglo
// (reportes de tabla) o un objeto. Todas filtran por req.cid (empresa) y no modifican datos.
export const ledgerReports = Router();

const range = (query) => ({ from: query.from || `${today().slice(0, 7)}-01`, to: query.to || today() });
const validContact = (cid, value) => {
  if (!value) throw Object.assign(new Error('Selecciona un tercero.'), { status: 400 });
  const contact = get('SELECT id,name,identification,email,phone FROM contacts WHERE id=? AND company_id=?', value, cid);
  if (!contact) throw Object.assign(new Error('Tercero no encontrado.'), { status: 404 });
  return contact;
};
const validAccount = (cid, value) => {
  if (!value) return null;
  const account = get('SELECT id,code,name,type FROM accounts WHERE id=? AND company_id=?', value, cid);
  if (!account) throw Object.assign(new Error('Cuenta no encontrada.'), { status: 404 });
  return account;
};
const amount = (value) => round2(Number(value) || 0);

ledgerReports.get('/cash-flow', h((req, res) => {
  const { from, to } = range(req.query);
  const bankAccount = req.query.account_id
    ? get('SELECT id FROM bank_accounts WHERE id=? AND company_id=?', req.query.account_id, req.cid)
    : null;
  if (req.query.account_id && !bankAccount)
    throw Object.assign(new Error('La cuenta de caja o banco no existe.'), { status: 404 });
  const accounts = bankAccount
    ? all('SELECT id,initial_balance FROM bank_accounts WHERE id=? AND company_id=?', bankAccount.id, req.cid)
    : all('SELECT id,initial_balance FROM bank_accounts WHERE company_id=? AND active=1', req.cid);
  const ids = accounts.map((account) => account.id);
  const placeholders = ids.map(() => '?').join(',') || 'NULL';
  const initial = accounts.reduce((sum, account) => sum + Number(account.initial_balance || 0), 0);
  const prior = get(`SELECT COALESCE(SUM(amount),0) value FROM bank_transactions
    WHERE company_id=? AND account_id IN (${placeholders}) AND date<?`, req.cid, ...ids, from).value;
  const txs = all(`SELECT bt.*, p.direction, EXISTS(
      SELECT 1 FROM payment_allocations pa WHERE pa.payment_id=p.id AND pa.category_id IS NOT NULL
    ) has_category, EXISTS(SELECT 1 FROM payment_allocations pa WHERE pa.payment_id=p.id
      AND (pa.sales_doc_id IS NOT NULL OR pa.purchase_doc_id IS NOT NULL)) has_document
    FROM bank_transactions bt LEFT JOIN payments p ON bt.ref_type IN ('payment_in','payment_out') AND p.id=bt.ref_id
    WHERE bt.company_id=? AND bt.account_id IN (${placeholders}) AND bt.date BETWEEN ? AND ?
    ORDER BY bt.date,bt.id`, req.cid, ...ids, from, to);
  const byMonth = new Map();
  for (const tx of txs) {
    const period = tx.date.slice(0, 7);
    if (!byMonth.has(period)) byMonth.set(period, {
      period, opening: 0, collections: 0, other_income: 0, supplier_payments: 0,
      expenses: 0, other_outflows: 0, net: 0, closing: 0,
    });
    const row = byMonth.get(period);
    const value = Math.abs(Number(tx.amount) || 0);
    if (tx.ref_type === 'payment_in') {
      row.collections += value;
    } else if (tx.ref_type === 'payment_out' && tx.has_document) {
      row.supplier_payments += value;
    } else if (tx.ref_type === 'payment_out' && tx.has_category) {
      row.expenses += value;
    } else if (Number(tx.amount) >= 0) {
      row.other_income += value;
    } else {
      row.other_outflows += value;
    }
    row.net += Number(tx.amount) || 0;
  }
  let opening = amount(initial + prior);
  const rows = [];
  const cursor = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  const last = new Date(`${to.slice(0, 7)}-01T00:00:00Z`);
  for (let count = 0; cursor <= last && count < 240; count++, cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
    const period = cursor.toISOString().slice(0, 7);
    const row = byMonth.get(period) || {
      period, collections: 0, other_income: 0, supplier_payments: 0, expenses: 0, other_outflows: 0, net: 0,
    };
    row.opening = opening;
    for (const key of ['collections', 'other_income', 'supplier_payments', 'expenses', 'other_outflows', 'net']) row[key] = amount(row[key]);
    row.closing = amount(row.opening + row.net);
    opening = row.closing;
    rows.push(row);
  }
  res.json(rows);
}));

ledgerReports.get('/ledger-by-third-party', h((req, res) => {
  const contact = validContact(req.cid, req.query.contact_id);
  const account = validAccount(req.cid, req.query.account_id);
  const { from, to } = range(req.query);
  const args = [req.cid, contact.id];
  let filter = '';
  if (account) { filter = ' AND l.account_id=?'; args.push(account.id); }
  const rows = all(`SELECT e.date,e.number entry_number,e.description,a.code account_code,a.name account_name,
      a.type,l.debit,l.credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
      JOIN accounts a ON a.id=l.account_id WHERE e.company_id=? AND l.contact_id=?${filter}
      AND e.date BETWEEN ? AND ? ORDER BY e.date,e.id,l.id`, ...args, from, to);
  // Saldo natural por cuenta: débito-crédito para activos/costos/gastos; crédito-débito para pasivos/patrimonio/ingresos.
  const signFor = (type) => ['asset', 'cost', 'expense'].includes(type) ? 1 : -1;
  const openingLines = all(`SELECT a.type,l.debit,l.credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
    JOIN accounts a ON a.id=l.account_id WHERE e.company_id=? AND l.contact_id=?${filter} AND e.date<?`, ...args, from);
  const opening = amount(openingLines.reduce((sum, row) => sum + signFor(row.type) * (row.debit - row.credit), 0));
  let balance = opening;
  const resultRows = rows.map((row) => {
    balance = amount(balance + signFor(row.type) * (row.debit - row.credit));
    return { ...row, debit: amount(row.debit), credit: amount(row.credit), balance };
  });
  res.json({ contact, opening_balance: opening, rows: resultRows,
    totals: { debit: amount(rows.reduce((sum, row) => sum + row.debit, 0)), credit: amount(rows.reduce((sum, row) => sum + row.credit, 0)) },
    closing_balance: balance });
}));

ledgerReports.get('/movements-by-third-party', h((req, res) => {
  const { from, to } = range(req.query);
  const account = validAccount(req.cid, req.query.account_id);
  const args = [req.cid, from, to];
  const accountFilter = account ? ' AND l.account_id=?' : '';
  if (account) args.push(account.id);
  const rows = all(`SELECT c.id contact_id,c.name,c.identification,COALESCE(SUM(l.debit),0) debit,
    COALESCE(SUM(l.credit),0) credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
    JOIN contacts c ON c.id=l.contact_id WHERE e.company_id=? AND e.date BETWEEN ? AND ?${accountFilter}
    GROUP BY c.id ORDER BY c.name`, ...args);
  res.json(rows.map((row) => ({ ...row, debit: amount(row.debit), credit: amount(row.credit), balance: amount(row.debit - row.credit) })));
}));

ledgerReports.get('/trial-balance-by-third-party', h((req, res) => {
  const { from, to } = range(req.query);
  const rows = all(`SELECT c.id contact_id,c.name,c.identification,a.code account_code,a.name account_name,a.type,
      COALESCE(SUM(CASE WHEN e.date<? THEN l.debit ELSE 0 END),0) opening_debit,
      COALESCE(SUM(CASE WHEN e.date<? THEN l.credit ELSE 0 END),0) opening_credit,
      COALESCE(SUM(CASE WHEN e.date BETWEEN ? AND ? THEN l.debit ELSE 0 END),0) debit,
      COALESCE(SUM(CASE WHEN e.date BETWEEN ? AND ? THEN l.credit ELSE 0 END),0) credit
    FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id
    JOIN contacts c ON c.id=l.contact_id WHERE e.company_id=? AND e.date<=?
    GROUP BY c.id,a.id ORDER BY c.name,a.code`, from, from, from, to, from, to, req.cid, to);
  // Opening and closing use each account's natural balance, matching TrialBalance.
  res.json(rows.map((row) => {
    const sign = ['asset', 'cost', 'expense'].includes(row.type) ? 1 : -1;
    return {
      contact_id: row.contact_id, name: row.name, identification: row.identification,
      account_code: row.account_code, account_name: row.account_name,
      opening: amount(sign * (row.opening_debit - row.opening_credit)), debit: amount(row.debit), credit: amount(row.credit),
      closing: amount(sign * (row.opening_debit - row.opening_credit + row.debit - row.credit)),
    };
  }));
}));
