/**
 * Contabilidad de partida doble.
 * Los asientos de documentos se generan (y regeneran) a partir del estado actual del documento:
 * cada mutación llama a post(cid, refType, refId), que borra el asiento previo y lo vuelve a crear.
 */
import { all, get, insert, run, db, addColumn, ensurePmD1JournalLineIndex, defaultsSeedData as companyDefaultsSeedData, ensureDefaults } from './db.js';
import { HttpError, round2, lineTaxes } from './lib.js';

// Catálogo base (República Dominicana, simplificado). [código, nombre, tipo, clave de sistema, es grupo]
const CHART = [
  ['1', 'Activos', 'asset', null, 1],
  ['11', 'Activo corriente', 'asset', null, 1],
  ['1101', 'Efectivo y equivalentes', 'asset', 'cash_group', 1],
  ['1102', 'Cuentas por cobrar clientes', 'asset', 'receivable', 0],
  ['1103', 'ITBIS pagado en compras', 'asset', 'itbis_paid', 0],
  ['1104', 'Inventario', 'asset', 'inventory', 0],
  ['1105', 'Anticipos y otros activos corrientes', 'asset', null, 0],
  ['12', 'Activo no corriente', 'asset', null, 1],
  ['1201', 'Propiedad, planta y equipo', 'asset', null, 0],
  ['1202', 'Depreciación acumulada', 'asset', null, 0],
  ['2', 'Pasivos', 'liability', null, 1],
  ['21', 'Pasivo corriente', 'liability', null, 1],
  ['2101', 'Cuentas por pagar proveedores', 'liability', 'payable', 0],
  ['2102', 'ITBIS por pagar', 'liability', 'itbis_payable', 0],
  ['2103', 'ITBIS retenido por pagar', 'liability', 'itbis_withheld', 0],
  ['2104', 'ISR retenido por pagar', 'liability', 'isr_withheld', 0],
  ['2105', 'Tarjetas de crédito', 'liability', 'card_group', 1],
  ['2106', 'Préstamos por pagar', 'liability', null, 0],
  ['3', 'Patrimonio', 'equity', null, 1],
  ['3101', 'Capital social', 'equity', null, 0],
  ['3102', 'Resultados acumulados', 'equity', null, 0],
  ['3103', 'Saldos de apertura', 'equity', 'opening', 0],
  ['4', 'Ingresos', 'income', null, 1],
  ['4101', 'Ventas de bienes y servicios', 'income', 'sales', 0],
  ['4102', 'Devoluciones en ventas', 'income', 'sales_returns', 0],
  ['4201', 'Otros ingresos', 'income', 'other_income', 0],
  ['5', 'Costos', 'cost', null, 1],
  ['5101', 'Costo de ventas', 'cost', 'cogs', 0],
  ['5102', 'Ajustes de inventario', 'cost', 'inventory_adjust', 0],
  ['6', 'Gastos', 'expense', 'expense_group', 1],
  ['6901', 'Otros gastos', 'expense', 'other_expense', 0],
];

export const TYPE_LABEL = { asset: 'Activos', liability: 'Pasivos', equity: 'Patrimonio', income: 'Ingresos', cost: 'Costos', expense: 'Gastos' };
// Naturaleza deudora (saldo = débito - crédito) o acreedora
export const isDebitNature = (type) => ['asset', 'cost', 'expense'].includes(type);

const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export function assertPeriodOpen(cid, date, { allowClosed = false } = {}) {
  if (!date) return;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  const valid = match && new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`).toISOString().slice(0, 10) === `${match[1]}-${match[2]}-${match[3]}`;
  if (!valid)
    throw new HttpError(400, 'La fecha contable no es válida.');
  const [, year, month] = match;
  const period = get("SELECT status FROM closing_periods WHERE company_id=? AND year=? AND month=?", cid, Number(year), Number(month));
  if (period?.status === 'closed' && !allowClosed)
    throw new HttpError(400, `El período contable ${MONTHS_ES[Number(month) - 1]} ${year} se encuentra cerrado.`);
  if (period && period.status !== 'open' && !(allowClosed && period.status === 'closed')) throw new HttpError(400, 'El estado del período contable no es válido.');
}

db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  parent_id INTEGER REFERENCES accounts(id),
  is_group INTEGER NOT NULL DEFAULT 0,
  system_key TEXT,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  date TEXT NOT NULL,
  number TEXT,
  description TEXT,
  ref_type TEXT NOT NULL,
  ref_id INTEGER,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  contact_id INTEGER REFERENCES contacts(id),
  description TEXT,
  debit REAL NOT NULL DEFAULT 0,
  credit REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_accounts_company ON accounts(company_id, code);
CREATE INDEX IF NOT EXISTS idx_je_ref ON journal_entries(company_id, ref_type, ref_id);
CREATE INDEX IF NOT EXISTS idx_je_date ON journal_entries(company_id, date);
CREATE INDEX IF NOT EXISTS idx_jl_account ON journal_lines(account_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account_entry ON journal_lines(account_id, entry_id);
`);
ensurePmD1JournalLineIndex();
addColumn('journal_lines', 'cost_center_id', 'INTEGER');
// Resumen de proyectos (NM3): costo real por centro de costo.
db.exec('CREATE INDEX IF NOT EXISTS idx_journal_lines_cost_center ON journal_lines(cost_center_id) WHERE cost_center_id IS NOT NULL');

// Columnas de enlace contable en tablas existentes (migración idempotente)
for (const [table, col, def] of [
  ['bank_accounts', 'ledger_account_id', 'INTEGER REFERENCES accounts(id)'],
  ['expense_categories', 'ledger_account_id', 'INTEGER REFERENCES accounts(id)'],
  ['bank_transactions', 'counter_account_id', 'INTEGER REFERENCES accounts(id)'],
  ['sales_docs', 'itbis_withheld', 'REAL NOT NULL DEFAULT 0'],
  ['sales_docs', 'isr_withheld', 'REAL NOT NULL DEFAULT 0'],
  ['sales_docs', 'footer', 'TEXT'],
  ['contacts', 'phone2', 'TEXT'],
]) {
  const cols = all(`PRAGMA table_info(${table})`).map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

/** Cuentas de sistema añadidas en versiones posteriores. */
const LATER = [
  ['11', '1106', 'ITBIS retenido por terceros', 'itbis_withheld_by_clients', 'asset'],
  ['11', '1107', 'ISR retenido por terceros', 'isr_withheld_by_clients', 'asset'],
  ['11', '1108', 'Anticipos a proveedores', 'supplier_advances', 'asset'],
  ['21', '2107', 'ISC por pagar', 'isc_payable', 'liability'],
  ['21', '2108', 'Propina legal por pagar', 'tip_payable', 'liability'],
  ['21', '2109', 'Otros impuestos por pagar', 'other_tax_payable', 'liability'],
  ['21', '2110', 'Anticipos de clientes', 'customer_advances', 'liability'],
  ['3', '3105', 'Resultados acumulados', 'retained_earnings', 'equity'],
  ['6', '6101', 'Pérdida por ajuste de inventario', 'inventory_adjustment_loss', 'expense'],
  ['4', '4202', 'Ingresos por sobrantes de inventario', 'inventory_adjustment_income', 'income'],
  ['6', '6102', 'Sueldos y salarios', 'payroll_salaries', 'expense'],
  ['6', '6103', 'Aportes TSS patronal', 'payroll_tss_employer', 'expense'],
  ['6', '6104', 'Aportes INFOTEP patronal', 'payroll_infotep_employer', 'expense'],
  ['21', '2111', 'TSS e INFOTEP por pagar', 'payroll_tss_payable', 'liability'],
  ['21', '2112', 'Sueldos y salarios por pagar', 'payroll_salaries_payable', 'liability'],
];
function ensureLaterAccounts(cid) {
  for (const [parentCode, code, name, key, type] of LATER) {
    const parent = get('SELECT id FROM accounts WHERE company_id=? AND code=?', cid, parentCode);
    if (parent && !get('SELECT 1 FROM accounts WHERE company_id=? AND system_key=?', cid, key))
      insert('accounts', { company_id: cid, code, name, type, parent_id: parent.id, is_group: 0, system_key: key });
  }
}

/** Datos y lógica fuente que determinan las siembras de ensureDefaults/ensureLedger. */
export function defaultsSeedData() {
  return {
    company: companyDefaultsSeedData(),
    ledger: { chart: CHART, laterAccounts: LATER },
    seedFunctions: {
      ensureDefaults: ensureDefaults.toString(),
      ensureLedger: ensureLedger.toString(),
      ensureLaterAccounts: ensureLaterAccounts.toString(),
      seedChart: seedChart.toString(),
      bankLedgerAccount: bankLedgerAccount.toString(),
      categoryLedgerAccount: categoryLedgerAccount.toString(),
      rebuildLedger: rebuildLedger.toString(),
    },
  };
}

/** Cuenta contable de un impuesto en ventas (pasivo) o compras (activo acreditable o null = al costo). */
const SALES_TAX_KEY = { ITBIS: 'itbis_payable', ISC: 'isc_payable', 'Propina legal': 'tip_payable' };
function taxAccount(cid, t, side) {
  const tax = t.tax_id ? get('SELECT * FROM taxes WHERE id=?', t.tax_id) : null;
  if (side === 'sales') return tax?.sales_account_id || sys(cid, SALES_TAX_KEY[t.type] || 'other_tax_payable').id;
  if (tax?.purchase_account_id) return tax.purchase_account_id;
  const creditable = tax ? tax.creditable : t.creditable ?? 1;
  return t.type === 'ITBIS' && creditable ? sys(cid, 'itbis_paid').id : null; // null: se suma al costo/gasto de la línea
}

const sys = (cid, key) => {
  const a = get('SELECT * FROM accounts WHERE company_id=? AND system_key=?', cid, key);
  if (!a) throw new HttpError(500, `Falta la cuenta contable del sistema "${key}".`);
  return a;
};

/** Siguiente código hijo disponible bajo un grupo (p. ej. 1101 → 110101, 110102…). */
function nextChildCode(cid, parent) {
  const kids = all('SELECT code FROM accounts WHERE company_id=? AND parent_id=?', cid, parent.id).map((r) => r.code);
  const width = parent.code.length >= 4 ? 2 : 4 - parent.code.length;
  for (let i = 1; ; i++) {
    const c = parent.code + String(i).padStart(width, '0');
    if (!kids.includes(c) && !get('SELECT 1 FROM accounts WHERE company_id=? AND code=?', cid, c)) return c;
  }
}

export function createAccount(cid, { name, parent_id, code, type, description, system_key }) {
  const parent = parent_id ? get('SELECT * FROM accounts WHERE id=? AND company_id=?', parent_id, cid) : null;
  if (parent_id && !parent) throw new HttpError(400, 'Cuenta padre inválida.');
  const finalCode = code || (parent ? nextChildCode(cid, parent) : null);
  if (!finalCode) throw new HttpError(400, 'Indica el código de la cuenta.');
  if (get('SELECT 1 FROM accounts WHERE company_id=? AND code=?', cid, finalCode)) throw new HttpError(409, `Ya existe una cuenta con el código ${finalCode}.`);
  if (parent && !parent.is_group) run('UPDATE accounts SET is_group=1 WHERE id=?', parent.id);
  return insert('accounts', {
    company_id: cid, code: finalCode, name, type: parent?.type || type, parent_id: parent?.id || null,
    is_group: 0, description: description || null, system_key: system_key || null,
  });
}

export function seedChart(cid) {
  const ids = {};
  for (const [code, name, type, key, group] of CHART) {
    // Padre = prefijo existente más largo (6901 → 6)
    let parent = null;
    for (let n = code.length - 1; n > 0 && !parent; n--) parent = ids[code.slice(0, n)] ?? null;
    ids[code] = insert('accounts', {
      company_id: cid, code, name, type, parent_id: parent, is_group: group, system_key: key,
    });
  }
}

/** Cuenta contable de una cuenta bancaria (la crea si no existe). */
export function bankLedgerAccount(cid, bank) {
  if (bank.ledger_account_id) return bank.ledger_account_id;
  const group = sys(cid, bank.type === 'credit_card' ? 'card_group' : 'cash_group');
  const id = createAccount(cid, { name: bank.name, parent_id: group.id });
  run('UPDATE bank_accounts SET ledger_account_id=? WHERE id=?', id, bank.id);
  return id;
}

export function categoryLedgerAccount(cid, cat) {
  if (cat.ledger_account_id) return cat.ledger_account_id;
  const group = sys(cid, 'expense_group');
  const code = cat.dgii_type ? `61${cat.dgii_type}` : undefined;
  const exists = code && get('SELECT id FROM accounts WHERE company_id=? AND code=?', cid, code);
  const id = exists ? exists.id : createAccount(cid, { name: cat.name, parent_id: group.id, code: code || undefined });
  run('UPDATE expense_categories SET ledger_account_id=? WHERE id=?', id, cat.id);
  return id;
}

/** Garantiza catálogo y enlaces para una empresa (migración de datos existentes incluida). */
export function ensureLedger(cid) {
  if (!get('SELECT 1 FROM accounts WHERE company_id=?', cid)) {
    seedChart(cid);
    ensureLaterAccounts(cid);
    for (const b of all('SELECT * FROM bank_accounts WHERE company_id=?', cid)) bankLedgerAccount(cid, b);
    for (const c of all('SELECT * FROM expense_categories WHERE company_id=?', cid)) categoryLedgerAccount(cid, c);
    rebuildLedger(cid);
  }
  ensureLaterAccounts(cid);
}

// ---------- Generación de asientos ----------

class Lines {
  constructor() { this.items = []; }
  dr(account_id, amount, extra = {}) { if (round2(amount) > 0) this.items.push({ account_id, debit: round2(amount), credit: 0, ...extra }); else if (round2(amount) < 0) this.cr(account_id, -amount, extra); return this; }
  cr(account_id, amount, extra = {}) { if (round2(amount) > 0) this.items.push({ account_id, debit: 0, credit: round2(amount), ...extra }); else if (round2(amount) < 0) this.dr(account_id, -amount, extra); return this; }
}

const SALES_LABEL = { invoice: 'Factura de venta', credit_note: 'Nota de crédito', sales_debit_note: 'Nota de débito de venta' };
const PURCH_LABEL = { bill: 'Factura de proveedor', debit_note: 'Nota débito de proveedor', minor_expense: 'Gasto menor' };

function buildOpening(cid, d, kind, normalType) {
  const batch = get('SELECT * FROM opening_balance_batches WHERE id=? AND company_id=? AND kind=?', d.opening_batch_id, cid, kind);
  const counter = batch && get('SELECT * FROM accounts WHERE id=? AND company_id=?', batch.counter_account_id, cid);
  if (!batch || counter?.type !== 'equity' || batch.control_account_id !== sys(cid, kind).id)
    throw new HttpError(400, 'Cuentas de apertura inválidas.');
  const L = new Lines();
  const debitControl = (kind === 'receivable') === (d.doc_type === normalType);
  L[debitControl ? 'dr' : 'cr'](batch.control_account_id, d.total, { contact_id: d.contact_id });
  L[debitControl ? 'cr' : 'dr'](batch.counter_account_id, d.total);
  return { date: d.date, description: `Saldo inicial ${d.number} - ${d.contact_name}`, lines: L.items };
}

function buildSales(cid, id) {
  const d = get('SELECT d.*, c.name contact_name FROM sales_docs d JOIN contacts c ON c.id=d.contact_id WHERE d.id=? AND d.company_id=?', id, cid);
  if (!d || !['invoice', 'credit_note', 'sales_debit_note'].includes(d.doc_type) || ['void', 'draft'].includes(d.status)) return null;
  if (d.opening_batch_id) return buildOpening(cid, d, 'receivable', 'invoice');
  const L = new Lines();
  const net = round2(d.subtotal - d.discount);
  const cost = round2(Math.abs(get(
    `SELECT COALESCE(SUM(m.quantity*m.unit_cost),0) v FROM inventory_movements m
     WHERE m.company_id=? AND ((m.ref_type=? AND m.ref_id=?) OR
       (m.ref_type='remission' AND m.ref_id IN (SELECT remission_id FROM sales_invoice_remissions WHERE invoice_id=?)))`,
    cid, d.doc_type === 'invoice' || d.doc_type === 'sales_debit_note' ? 'sale' : 'credit_note', d.id, d.id).v));
  const ctx = { contact_id: d.contact_id };
  // Impuestos agrupados por cuenta contable
  const taxByAcc = {};
  for (const l of all('SELECT * FROM sales_doc_lines WHERE doc_id=?', d.id))
    for (const t of lineTaxes(l)) if (t.amount) { const a = taxAccount(cid, t, 'sales'); taxByAcc[a] = (taxByAcc[a] || 0) + t.amount; }
  if (d.doc_type === 'invoice' || d.doc_type === 'sales_debit_note') {
    L.dr(sys(cid, 'receivable').id, d.total - d.itbis_withheld - d.isr_withheld, ctx)
      .dr(sys(cid, 'itbis_withheld_by_clients').id, d.itbis_withheld).dr(sys(cid, 'isr_withheld_by_clients').id, d.isr_withheld)
      .cr(sys(cid, 'sales').id, net);
    for (const [a, v] of Object.entries(taxByAcc)) L.cr(Number(a), v);
    L.dr(sys(cid, 'cogs').id, cost).cr(sys(cid, 'inventory').id, cost);
  } else {
    L.dr(sys(cid, 'sales_returns').id, net);
    for (const [a, v] of Object.entries(taxByAcc)) L.dr(Number(a), v);
    L.cr(sys(cid, 'receivable').id, d.total, ctx);
    L.dr(sys(cid, 'inventory').id, cost).cr(sys(cid, 'cogs').id, cost);
  }
  return { date: d.date, description: `${SALES_LABEL[d.doc_type]} ${d.number} - ${d.contact_name}`, lines: L.items, cost_center_id: d.cost_center_id };
}

function buildPurchase(cid, id) {
  const d = get('SELECT d.*, c.name contact_name FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id WHERE d.id=? AND d.company_id=?', id, cid);
  if (!d || !['bill', 'debit_note', 'minor_expense'].includes(d.doc_type) || d.status === 'void') return null;
  if (d.opening_batch_id) return buildOpening(cid, d, 'payable', 'bill');
  const L = new Lines();
  const sign = d.doc_type === 'debit_note' ? -1 : 1;
  const ctx = { contact_id: d.contact_id };
  for (const l of all('SELECT * FROM purchase_doc_lines WHERE doc_id=?', d.id)) {
    let acc;
    if (l.item_id) {
      const it = get('SELECT type, track_inventory FROM items WHERE id=?', l.item_id);
      acc = it?.type === 'product' && it.track_inventory ? sys(cid, 'inventory').id : sys(cid, 'other_expense').id;
    } else {
      const cat = get('SELECT * FROM expense_categories WHERE id=?', l.category_id);
      acc = cat ? categoryLedgerAccount(cid, cat) : sys(cid, 'other_expense').id;
    }
    // Impuestos no acreditables (ISC, propina, ITBIS no acreditable…) se suman al costo de la línea
    let lineCost = l.subtotal;
    for (const t of lineTaxes(l)) {
      if (!t.amount) continue;
      const ta = taxAccount(cid, t, 'purchase');
      if (ta) L.dr(ta, sign * t.amount); else lineCost += t.amount;
    }
    L.dr(acc, sign * lineCost, { description: l.description || null });
  }
  L.cr(sys(cid, 'payable').id, sign * (d.total - d.itbis_withheld - d.isr_withheld), ctx);
  L.cr(sys(cid, 'itbis_withheld').id, sign * d.itbis_withheld);
  L.cr(sys(cid, 'isr_withheld').id, sign * d.isr_withheld);
  return { date: d.date, description: `${PURCH_LABEL[d.doc_type]} ${d.ncf || d.number} - ${d.contact_name}`, lines: L.items, cost_center_id: d.cost_center_id };
}

function buildPayment(cid, id) {
  const p = get('SELECT p.*, c.name contact_name FROM payments p LEFT JOIN contacts c ON c.id=p.contact_id WHERE p.id=? AND p.company_id=?', id, cid);
  if (!p || p.status === 'void') return null;
  const bank = bankLedgerAccount(cid, get('SELECT * FROM bank_accounts WHERE id=?', p.account_id));
  const L = new Lines();
  const ctx = { contact_id: p.contact_id };
  if (p.kind === 'advance') {
    if (p.direction === 'in') L.dr(bank, p.amount).cr(sys(cid, 'customer_advances').id, p.amount, ctx);
    else L.dr(sys(cid, 'supplier_advances').id, p.amount, ctx).cr(bank, p.amount);
    return { date: p.date, description: `${p.direction === 'in' ? 'Anticipo recibido' : 'Anticipo a proveedor'} ${p.number}${p.contact_name ? ' - ' + p.contact_name : ''}`, lines: L.items, cost_center_id: p.cost_center_id };
  }
  for (const a of all('SELECT * FROM payment_allocations WHERE payment_id=?', p.id)) {
    if (p.direction === 'in') {
      L.dr(bank, a.amount);
      L.cr(a.sales_doc_id ? sys(cid, 'receivable').id : sys(cid, 'other_income').id, a.amount, ctx);
    } else {
      if (a.sales_doc_id) {
        L.dr(sys(cid, 'receivable').id, a.amount, ctx).cr(bank, a.amount);
        continue;
      }
      const cat = a.category_id && get('SELECT * FROM expense_categories WHERE id=?', a.category_id);
      L.dr(a.purchase_doc_id ? sys(cid, 'payable').id : cat ? categoryLedgerAccount(cid, cat) : sys(cid, 'other_expense').id, a.amount,
        { ...ctx, description: a.description || null });
      L.cr(bank, a.amount);
    }
  }
  return { date: p.date, description: `${p.direction === 'in' ? 'Pago recibido' : 'Pago'} ${p.number}${p.contact_name ? ' - ' + p.contact_name : ''}`, lines: L.items, cost_center_id: p.cost_center_id };
}

function buildAdvanceApplication(cid, id) {
  const a = get(`SELECT a.*, p.direction, p.contact_id, s.number sales_number, pd.number purchase_number
    FROM advance_applications a JOIN payments p ON p.id=a.payment_id
    LEFT JOIN sales_docs s ON s.id=a.sales_doc_id LEFT JOIN purchase_docs pd ON pd.id=a.purchase_doc_id
    WHERE a.id=? AND a.company_id=? AND p.status<>'void'`, id, cid);
  if (!a) return null;
  const L = new Lines();
  if (a.direction === 'in') L.dr(sys(cid, 'customer_advances').id, a.amount, { contact_id: a.contact_id })
    .cr(sys(cid, 'receivable').id, a.amount, { contact_id: a.contact_id });
  else L.dr(sys(cid, 'payable').id, a.amount, { contact_id: a.contact_id })
    .cr(sys(cid, 'supplier_advances').id, a.amount, { contact_id: a.contact_id });
  return { date: a.date, description: `Aplicación de anticipo a ${a.sales_number || a.purchase_number}`, lines: L.items };
}

function buildAdjustment(cid, refId) {
  const physical = refId < 0 && get('SELECT * FROM inventory_adjustments WHERE id=? AND company_id=?', -refId, cid);
  if (physical) {
    const L = new Lines();
    const inventory = sys(cid, 'inventory').id;
    const loss = sys(cid, 'inventory_adjustment_loss').id;
    const income = sys(cid, 'inventory_adjustment_income').id;
    for (const line of all('SELECT * FROM inventory_adjustment_lines WHERE adjustment_id=? ORDER BY id', physical.id)) {
      if (line.diff_qty < 0) L.dr(loss, line.total_cost).cr(inventory, line.total_cost);
      else if (line.diff_qty > 0) L.dr(inventory, line.total_cost).cr(income, line.total_cost);
    }
    const reasons = { conteo_fisico: 'Conteo físico', merma: 'Merma', danio: 'Daño', sobrante: 'Sobrante', otro: 'Otro' };
    return { date: physical.date, description: `Ajuste ${physical.number} · ${reasons[physical.reason] || physical.reason}${physical.notes ? ` · ${physical.notes}` : ''}`, lines: L.items };
  }
  const moves = all(`SELECT * FROM inventory_movements WHERE company_id=? AND ref_type='adjustment' AND ref_id IS ?`, cid, refId ?? null);
  if (!moves.length) return null;
  const L = new Lines();
  const value = round2(moves.reduce((s, m) => s + m.quantity * m.unit_cost, 0));
  const initial = moves.every((m) => m.note === 'Cantidad inicial');
  L.dr(sys(cid, 'inventory').id, value).cr(sys(cid, initial ? 'opening' : 'inventory_adjust').id, value);
  return { date: moves[0].date, description: initial ? 'Inventario inicial' : `Ajuste de inventario${moves[0].note ? ' - ' + moves[0].note : ''}`, lines: L.items };
}

function buildBankOpening(cid, id) {
  const b = get('SELECT * FROM bank_accounts WHERE id=? AND company_id=?', id, cid);
  if (!b || !b.initial_balance) return null;
  const acc = bankLedgerAccount(cid, b);
  const L = new Lines().dr(acc, b.initial_balance).cr(sys(cid, 'opening').id, b.initial_balance);
  return { date: b.initial_date || b.created_at?.slice(0, 10) || new Date().toISOString().slice(0, 10), description: `Saldo inicial ${b.name}`, lines: L.items };
}

function buildBankTx(cid, id) {
  const t = get('SELECT * FROM bank_transactions WHERE id=? AND company_id=?', id, cid);
  if (!t || !['manual', 'transfer'].includes(t.ref_type)) return null;
  if (t.ref_type === 'transfer' && t.amount > 0) return null; // la transferencia se registra desde la salida
  const bank = bankLedgerAccount(cid, get('SELECT * FROM bank_accounts WHERE id=?', t.account_id));
  const L = new Lines();
  if (t.ref_type === 'transfer') {
    const dest = get(`SELECT * FROM bank_transactions WHERE company_id=? AND ref_type='transfer' AND ref_id=? AND id<>?`, cid, t.ref_id, t.id);
    if (!dest) return null;
    const destAcc = bankLedgerAccount(cid, get('SELECT * FROM bank_accounts WHERE id=?', dest.account_id));
    L.dr(destAcc, -t.amount).cr(bank, -t.amount);
  } else {
    const counter = t.counter_account_id || sys(cid, t.amount > 0 ? 'other_income' : 'other_expense').id;
    if (t.amount > 0) L.dr(bank, t.amount).cr(counter, t.amount);
    else L.dr(counter, -t.amount).cr(bank, -t.amount);
  }
  return { date: t.date, description: t.description, lines: L.items };
}

function buildPayrollPeriod(cid, id) {
  const period = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', id, cid);
  if (!period || period.status === 'draft' || period.status === 'void') return null;
  ensureLaterAccounts(cid);
  const L = new Lines();
  const salExp = sys(cid, 'payroll_salaries') || sys(cid, 'other_expense');
  L.dr(salExp.id, period.total_gross);
  if (period.total_tss_employer > 0) {
    const tssExp = sys(cid, 'payroll_tss_employer') || sys(cid, 'other_expense');
    L.dr(tssExp.id, period.total_tss_employer);
  }
  if (period.total_infotep_employer > 0) {
    const infotepExp = sys(cid, 'payroll_infotep_employer') || sys(cid, 'other_expense');
    L.dr(infotepExp.id, period.total_infotep_employer);
  }

  const totalTssPayable = round2((period.total_tss_employee || 0) + (period.total_tss_employer || 0) + (period.total_infotep_employer || 0));
  if (totalTssPayable > 0) {
    const tssLiab = sys(cid, 'payroll_tss_payable') || sys(cid, 'other_tax_payable');
    L.cr(tssLiab.id, totalTssPayable);
  }
  if (period.total_isr_employee > 0) {
    const isrLiab = sys(cid, 'isr_withheld') || sys(cid, 'other_tax_payable');
    L.cr(isrLiab.id, period.total_isr_employee);
  }
  if (period.total_other_deductions > 0) {
    const otherLiab = sys(cid, 'other_tax_payable');
    L.cr(otherLiab.id, period.total_other_deductions);
  }
  const netPayable = sys(cid, 'payroll_salaries_payable') || sys(cid, 'payable');
  L.cr(netPayable.id, period.total_net);

  return { date: period.payment_date || period.end_date, description: `Nómina ${period.name}`, lines: L.items };
}

const BUILDERS = {
  sales: buildSales, purchase: buildPurchase, payment: buildPayment, advance_application: buildAdvanceApplication, adjustment: buildAdjustment,
  bank_opening: buildBankOpening, bank_tx: buildBankTx, payroll_period: buildPayrollPeriod,
};

/** (Re)genera el asiento de un documento. */
export function post(cid, refType, refId) {
  const previous = get('SELECT date FROM journal_entries WHERE company_id=? AND ref_type=? AND ref_id IS ? ORDER BY id DESC LIMIT 1', cid, refType, refId);
  assertPeriodOpen(cid, previous?.date);
  const e = BUILDERS[refType](cid, refId);
  assertPeriodOpen(cid, e?.date);
  run('DELETE FROM journal_entries WHERE company_id=? AND ref_type=? AND ref_id IS ?', cid, refType, refId);
  if (!e || !e.lines.length) return null;
  if (e.cost_center_id) e.lines = e.lines.map((l) => ({ cost_center_id: e.cost_center_id, ...l }));
  return writeEntry(cid, { ...e, ref_type: refType, ref_id: refId });
}

export function writeEntry(cid, { date, description, lines, ref_type, ref_id, number, created_by, allowClosedPeriod = false }) {
  assertPeriodOpen(cid, date, { allowClosed: allowClosedPeriod });
  const dr = round2(lines.reduce((s, l) => s + l.debit, 0));
  const cr = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(dr - cr) > 0.01) throw new HttpError(400, `El asiento no cuadra (débitos ${dr} ≠ créditos ${cr}).`);
  const id = insert('journal_entries', { company_id: cid, date, description, ref_type, ref_id: ref_id ?? null, number: number || null, created_by: created_by || null });
  for (const l of lines) {
    insert('journal_lines', {
      entry_id: id, account_id: l.account_id, contact_id: l.contact_id || null, description: l.description || null,
      debit: round2(l.debit), credit: round2(l.credit), cost_center_id: l.cost_center_id || null,
    });
  }
  return id;
}

export function rebuildLedger(cid) {
  run(`DELETE FROM journal_entries WHERE company_id=? AND ref_type<>'manual'`, cid);
  for (const b of all('SELECT id FROM bank_accounts WHERE company_id=?', cid)) post(cid, 'bank_opening', b.id);
  for (const d of all(`SELECT id FROM sales_docs WHERE company_id=? AND doc_type IN ('invoice','credit_note','sales_debit_note')`, cid)) post(cid, 'sales', d.id);
  for (const d of all(`SELECT id FROM purchase_docs WHERE company_id=? AND doc_type IN ('bill','debit_note','minor_expense')`, cid)) post(cid, 'purchase', d.id);
  for (const p of all('SELECT id FROM payments WHERE company_id=?', cid)) post(cid, 'payment', p.id);
  for (const a of all('SELECT id FROM advance_applications WHERE company_id=?', cid)) post(cid, 'advance_application', a.id);
  for (const a of all(`SELECT DISTINCT ref_id FROM inventory_movements WHERE company_id=? AND ref_type='adjustment'`, cid)) post(cid, 'adjustment', a.ref_id);
  for (const t of all(`SELECT id FROM bank_transactions WHERE company_id=? AND ref_type IN ('manual','transfer')`, cid)) post(cid, 'bank_tx', t.id);
  for (const p of all(`SELECT id FROM payroll_periods WHERE company_id=? AND status IN ('approved','paid')`, cid)) {
    run('UPDATE payroll_periods SET journal_entry_id=? WHERE id=? AND company_id=?', post(cid, 'payroll_period', p.id), p.id, cid);
  }
}

/** Saldos por cuenta (incluye acumulado en grupos). */
export function balances(cid, { from, to, cost_center_id } = {}) {
  const accounts = all('SELECT * FROM accounts WHERE company_id=? ORDER BY code', cid);
  let sql = `SELECT l.account_id, SUM(l.debit) debit, SUM(l.credit) credit FROM journal_lines l
    JOIN journal_entries e ON e.id=l.entry_id WHERE e.company_id=?`;
  const p = [cid];
  if (from) { sql += ' AND e.date>=?'; p.push(from); }
  if (to) { sql += ' AND e.date<=?'; p.push(to); }
  if (cost_center_id) { sql += ' AND l.cost_center_id=?'; p.push(cost_center_id); }
  const sums = Object.fromEntries(all(sql + ' GROUP BY l.account_id', ...p).map((r) => [r.account_id, r]));
  const byId = Object.fromEntries(accounts.map((a) => [a.id, { ...a, debit: sums[a.id]?.debit || 0, credit: sums[a.id]?.credit || 0 }]));
  // Acumular en ancestros (de hojas hacia arriba)
  for (const a of [...accounts].sort((x, y) => y.code.length - x.code.length)) {
    const node = byId[a.id];
    if (node.parent_id && byId[node.parent_id]) {
      byId[node.parent_id].debit += node.debit;
      byId[node.parent_id].credit += node.credit;
    }
  }
  return accounts.map((a) => {
    const n = byId[a.id];
    const balance = isDebitNature(a.type) ? n.debit - n.credit : n.credit - n.debit;
    return { ...n, debit: round2(n.debit), credit: round2(n.credit), balance: round2(balance) };
  });
}
