import { boundedAuditPayload, entrySnapshot, ledgerSnapshotSummary } from '../audit-snapshot.js';
import { Router } from 'express';
import { all, get, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { h, HttpError, round2, today } from '../lib.js';
import { requireAdmin } from './auth.js';
import { assertPeriodOpen, balances, createAccount, isDebitNature, rebuildLedger, TYPE_LABEL, writeEntry } from '../ledger.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';

export const accounting = Router();

function dominicanTimestamp() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

accounting.get('/closing-periods', h((req, res) => {
  const year = Number(req.query.year || today().slice(0, 4));
  if (!Number.isInteger(year) || year < 1900 || year > 9999) throw new HttpError(400, 'El año indicado no es válido.');
  const periods = tx(() => {
    for (let month = 1; month <= 12; month++)
      run("INSERT OR IGNORE INTO closing_periods (company_id,year,month,status) VALUES (?,?,?,'open')", req.cid, year, month);
    const closed = !!get("SELECT 1 FROM journal_entries WHERE company_id=? AND ref_type='year_close' AND number=?", req.cid, `CY-${year}`);
    return all('SELECT * FROM closing_periods WHERE company_id=? AND year=? ORDER BY month', req.cid, year).map((p) => ({ ...p, year_closed: closed }));
  });
  res.json(periods);
}));

accounting.post('/closing-periods/:id/toggle', h((req, res) => {
  const period = tx(() => {
    const current = get('SELECT * FROM closing_periods WHERE id=? AND company_id=?', req.params.id, req.cid);
    if (!current) throw new HttpError(404, 'Período contable no encontrado.');
    if (current.status === 'closed') {
      if (req.user.role !== 'admin') throw new HttpError(403, 'Solo un administrador puede reabrir un período contable.');
      run("UPDATE closing_periods SET status='open',reopened_at=?,reopened_by=? WHERE id=? AND company_id=?",
        dominicanTimestamp(), req.user.id, current.id, req.cid);
    } else if (current.status === 'open') {
      run("UPDATE closing_periods SET status='closed',closed_at=?,closed_by=? WHERE id=? AND company_id=?",
        dominicanTimestamp(), req.user.id, current.id, req.cid);
    } else throw new HttpError(400, 'El estado del período contable no es válido.');
    return get('SELECT * FROM closing_periods WHERE id=? AND company_id=?', current.id, req.cid);
  });
  res.json(period);
}));

accounting.post('/close-year', requireAdmin, h((req, res) => {
  const year = Number(req.body?.year);
  if (!Number.isInteger(year) || year < 1900 || year > 9999) throw new HttpError(400, 'El año indicado no es válido.');
  const result = tx(() => {
    const periods = all('SELECT month,status FROM closing_periods WHERE company_id=? AND year=?', req.cid, year);
    if (periods.length !== 12 || periods.some((p) => p.status !== 'closed'))
      throw new HttpError(400, 'Debes cerrar los 12 períodos contables antes de cerrar el ejercicio.');
    const number = `CY-${year}`;
    if (get("SELECT id FROM journal_entries WHERE company_id=? AND ref_type='year_close' AND number=?", req.cid, number))
      throw new HttpError(409, `El ejercicio ${year} ya fue cerrado.`);

    const rows = all(`SELECT a.id,a.code,a.name,COALESCE(SUM(l.debit),0) debit,COALESCE(SUM(l.credit),0) credit
      FROM accounts a JOIN journal_lines l ON l.account_id=a.id JOIN journal_entries e ON e.id=l.entry_id
      WHERE a.company_id=? AND e.company_id=? AND e.date BETWEEN ? AND ?
        AND (a.code LIKE '4%' OR a.code LIKE '5%' OR a.code LIKE '6%')
      GROUP BY a.id ORDER BY a.code`, req.cid, req.cid, `${year}-01-01`, `${year}-12-31`);
    const lines = [];
    let netRaw = 0;
    for (const row of rows) {
      const balance = round2(row.debit - row.credit);
      if (!balance) continue;
      netRaw = round2(netRaw + balance);
      lines.push({ account_id: row.id, debit: balance < 0 ? -balance : 0, credit: balance > 0 ? balance : 0, description: `Cierre ${row.code} · ${row.name}` });
    }
    if (!lines.length) throw new HttpError(400, `No hay movimientos de ingresos, costos o gastos para cerrar en ${year}.`);
    const retained = get("SELECT id FROM accounts WHERE company_id=? AND system_key='retained_earnings'", req.cid);
    if (!retained) throw new HttpError(500, 'Falta la cuenta Resultados acumulados.');
    lines.push({ account_id: retained.id, debit: netRaw > 0 ? netRaw : 0, credit: netRaw < 0 ? -netRaw : 0, description: 'Resultado neto del ejercicio' });
    const entry_id = writeEntry(req.cid, {
      date: `${year}-12-31`, description: `Cierre del ejercicio ${year}`, lines,
      ref_type: 'year_close', number, created_by: req.user.id, allowClosedPeriod: true,
    });
    return { entry_id, number, year, result: round2(-netRaw) };
  });
  res.status(201).json(result);
}));

const REF_LABEL = {
  sales: 'Venta', purchase: 'Compra', payment: 'Pago', adjustment: 'Inventario', bank_opening: 'Saldo inicial',
  bank_tx: 'Banco', manual: 'Entrada de diario', year_close: 'Cierre de ejercicio',
};

// ---------- Catálogo de cuentas ----------
accounting.get('/accounts', h((req, res) => res.json(balances(req.cid, { to: req.query.to }))));

accounting.post('/accounts', requireAdmin, h((req, res) => {
  const { name, parent_id, code, description } = req.body || {};
  if (!name || !parent_id) throw new HttpError(400, 'Nombre y cuenta padre son obligatorios.');
  const id = tx(() => createAccount(req.cid, { name, parent_id, code, description }));
  res.status(201).json(get('SELECT * FROM accounts WHERE id=?', id));
}));

accounting.put('/accounts/:id', requireAdmin, h((req, res) => {
  const a = get('SELECT * FROM accounts WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!a) throw new HttpError(404, 'Cuenta no encontrada.');
  const { name, description, active } = req.body || {};
  run('UPDATE accounts SET name=COALESCE(?,name), description=?, active=COALESCE(?,active) WHERE id=?', name ?? null, description ?? a.description, active ?? null, a.id);
  res.json(get('SELECT * FROM accounts WHERE id=?', a.id));
}));

accounting.delete('/accounts/:id', requireAdmin, h((req, res) => {
  const a = get('SELECT * FROM accounts WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!a) throw new HttpError(404, 'Cuenta no encontrada.');
  if (a.system_key) throw new HttpError(400, 'Esta cuenta es usada por el sistema y no se puede eliminar.');
  if (get('SELECT 1 FROM accounts WHERE parent_id=?', a.id)) throw new HttpError(400, 'La cuenta tiene subcuentas.');
  if (get('SELECT 1 FROM journal_lines WHERE account_id=?', a.id)) throw new HttpError(400, 'La cuenta tiene movimientos. Puedes desactivarla.');
  if (get('SELECT 1 FROM bank_accounts WHERE ledger_account_id=?1 UNION SELECT 1 FROM expense_categories WHERE ledger_account_id=?1', a.id))
    throw new HttpError(400, 'La cuenta está asociada a un banco o categoría de gasto.');
  run('DELETE FROM accounts WHERE id=?', a.id);
  res.json({ ok: true });
}));

/** Libro mayor de una cuenta (incluye subcuentas). */
accounting.get('/accounts/:id/ledger', h((req, res) => {
  const a = get('SELECT * FROM accounts WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!a) throw new HttpError(404, 'Cuenta no encontrada.');
  const { from, to } = req.query;
  const codes = `(SELECT id FROM accounts WHERE company_id=?1 AND (code = ?2 OR code LIKE ?2 || '%'))`;
  const opening = from ? get(
    `SELECT COALESCE(SUM(l.debit),0) d, COALESCE(SUM(l.credit),0) c FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
     WHERE e.company_id=?1 AND l.account_id IN ${codes} AND e.date < ?3`, req.cid, a.code, from) : { d: 0, c: 0 };
  const sign = isDebitNature(a.type) ? 1 : -1;
  let bal = round2(sign * (opening.d - opening.c));
  const rows = all(
    `SELECT e.id entry_id, e.date, e.description, e.ref_type, e.ref_id, e.number, l.debit, l.credit, ac.code account_code, ac.name account_name, c.name contact_name
     FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts ac ON ac.id=l.account_id LEFT JOIN contacts c ON c.id=l.contact_id
     WHERE e.company_id=?1 AND l.account_id IN ${codes} ${from ? 'AND e.date >= ?3' : ''} ${to ? `AND e.date <= ?${from ? 4 : 3}` : ''}
     ORDER BY e.date, e.id`, ...[req.cid, a.code, from, to].filter((x) => x !== undefined));
  for (const r of rows) { bal = round2(bal + sign * (r.debit - r.credit)); r.balance = bal; r.ref_label = REF_LABEL[r.ref_type]; }
  res.json({ account: { ...a, type_label: TYPE_LABEL[a.type] }, opening: round2(sign * (opening.d - opening.c)), rows, closing: bal });
}));

// ---------- Entradas de diario ----------
function loadEntry(cid, id) {
  const e = get('SELECT * FROM journal_entries WHERE id=? AND company_id=?', id, cid);
  if (!e) throw new HttpError(404, 'Asiento no encontrado.');
  e.lines = all(
    `SELECT l.*, a.code account_code, a.name account_name, c.name contact_name FROM journal_lines l
     JOIN accounts a ON a.id=l.account_id LEFT JOIN contacts c ON c.id=l.contact_id WHERE l.entry_id=? ORDER BY l.id`, id);
  e.ref_label = REF_LABEL[e.ref_type];
  return e;
}

accounting.get('/entries', h((req, res) => {
  const { from, to, manual, q } = req.query;
  const cap = listHardCap();
  let sql = `SELECT e.*, (SELECT SUM(debit) FROM journal_lines WHERE entry_id=e.id) total FROM journal_entries e WHERE e.company_id=?`;
  let countSql = 'SELECT COUNT(*) count FROM journal_entries e WHERE e.company_id=?';
  const p = [req.cid];
  if (manual) { sql += ` AND e.ref_type='manual'`; countSql += ` AND e.ref_type='manual'`; }
  if (from) { sql += ' AND e.date>=?'; countSql += ' AND e.date>=?'; p.push(from); }
  if (to) { sql += ' AND e.date<=?'; countSql += ' AND e.date<=?'; p.push(to); }
  if (q) { sql += ' AND (e.description LIKE ? OR e.number LIKE ?)'; countSql += ' AND (e.description LIKE ? OR e.number LIKE ?)'; p.push(`%${q}%`, `%${q}%`); }
  const total = get(countSql, ...p).count;
  const rows = all(sql + ' ORDER BY e.date DESC, e.id DESC LIMIT ?', ...p, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/accounting/entries', companyId: req.cid, limit: cap });
  res.json(rows.map((r) => ({ ...r, ref_label: REF_LABEL[r.ref_type] })));
}));

/** Libro diario: asientos con sus líneas. */
accounting.get('/journal', h((req, res) => {
  const { from, to } = req.query;
  const cap = listHardCap();
  const params = [req.cid, from || '0000-01-01', to || today()];
  const total = get('SELECT COUNT(*) count FROM journal_entries WHERE company_id=? AND date BETWEEN ? AND ?', ...params).count;
  const ids = all(`SELECT id FROM journal_entries WHERE company_id=? AND date BETWEEN ? AND ? ORDER BY date, id LIMIT ?`, ...params, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/accounting/journal', companyId: req.cid, limit: cap });
  res.json(ids.map(({ id }) => loadEntry(req.cid, id)));
}));

accounting.get('/entries/:id', h((req, res) => res.json(loadEntry(req.cid, req.params.id))));

function validateManual(cid, b) {
  const lines = (b.lines || []).map((l) => ({
    account_id: Number(l.account_id), contact_id: l.contact_id || null, description: l.description || null,
    debit: round2(Number(l.debit) || 0), credit: round2(Number(l.credit) || 0),
  })).filter((l) => l.account_id && (l.debit || l.credit));
  if (lines.length < 2) throw new HttpError(400, 'El asiento necesita al menos dos líneas con valores.');
  for (const l of lines) {
    if (l.debit && l.credit) throw new HttpError(400, 'Cada línea debe tener débito o crédito, no ambos.');
    const a = get('SELECT * FROM accounts WHERE id=? AND company_id=?', l.account_id, cid);
    if (!a) throw new HttpError(400, 'Cuenta contable inválida.');
    if (a.is_group) throw new HttpError(400, `"${a.name}" es una cuenta de agrupación; elige una subcuenta.`);
  }
  return lines;
}

accounting.post('/entries', h((req, res) => {
  const b = req.body || {};
  const id = tx(() => {
    const lines = validateManual(req.cid, b);
    const n = get(`SELECT COUNT(*) n FROM journal_entries WHERE company_id=? AND ref_type='manual'`, req.cid).n + 1;
    const id = writeEntry(req.cid, {
      date: b.date || today(), description: b.description || 'Entrada de diario', lines, ref_type: 'manual',
      number: `ED-${String(n).padStart(6, '0')}`, created_by: req.user.id,
    });
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'created', entity: 'journal_entry', entityId: id,
      after: get('SELECT id,number,date,description,ref_type FROM journal_entries WHERE id=? AND company_id=?', id, req.cid) });
    return id;
  });
  res.status(201).json(loadEntry(req.cid, id));
}));

accounting.delete('/entries/:id', h((req, res) => {
  const e = get('SELECT * FROM journal_entries WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!e) throw new HttpError(404, 'Asiento no encontrado.');
  if (e.ref_type !== 'manual') throw new HttpError(400, 'Los asientos automáticos se modifican desde su documento de origen.');
  assertPeriodOpen(req.cid, e.date);
  tx(() => {
    const auditBefore = boundedAuditPayload(entrySnapshot(req.cid, e.id));
    run('DELETE FROM journal_entries WHERE id=?', e.id);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'deleted', entity: 'journal_entry', entityId: e.id,
      before: auditBefore });
  });
  res.json({ ok: true });
}));

accounting.post('/rebuild', requireAdmin, h((req, res) => {
  tx(() => {
    const before = boundedAuditPayload(ledgerSnapshotSummary(req.cid));
    rebuildLedger(req.cid);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'ledger_rebuilt', entity: 'ledger',
      before, after: boundedAuditPayload(ledgerSnapshotSummary(req.cid)) });
  });
  res.json({ ok: true });
}));

// ---------- Estados financieros ----------
accounting.get('/trial-balance', h((req, res) => {
  const { from, to } = req.query;
  res.json(balances(req.cid, { from, to: to || today() }).filter((a) => a.debit || a.credit));
}));

accounting.get('/balance-sheet', h((req, res) => {
  const to = req.query.to || today();
  const b = balances(req.cid, { to });
  const top = (t) => b.find((a) => a.type === t && !a.parent_id)?.balance || 0;
  const result = round2(top('income') - top('cost') - top('expense'));
  res.json({
    to, accounts: b.filter((a) => ['asset', 'liability', 'equity'].includes(a.type)),
    assets: top('asset'), liabilities: top('liability'), equity: top('equity'), result,
    check: round2(top('asset') - top('liability') - top('equity') - result),
  });
}));

accounting.get('/income-statement', h((req, res) => {
  const from = req.query.from || today().slice(0, 4) + '-01-01';
  const to = req.query.to || today();
  const b = balances(req.cid, { from, to, cost_center_id: req.query.cost_center_id }).filter((a) => ['income', 'cost', 'expense'].includes(a.type));
  const top = (t) => b.find((a) => a.type === t && !a.parent_id)?.balance || 0;
  const income = top('income'), cost = top('cost'), expense = top('expense');
  res.json({
    from, to, accounts: b, income, cost, gross: round2(income - cost), expense, net: round2(income - cost - expense),
  });
}));
