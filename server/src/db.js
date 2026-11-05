import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYSTEM_PROFILES } from './profile-defaults.js';
import { recordSlowQuery } from './metrics.js';
import { MIGRATIONS } from './migrations.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'devs_erp.db');

function boundedInteger(name, fallback, minimum, maximum) {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}

export const dbPath = DB_PATH;

export const db = new DatabaseSync(DB_PATH);
const freshDatabase = !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='companies'").get();
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
const busyTimeout = boundedInteger('DB_BUSY_TIMEOUT_MS', 5000, 0, 60000);
const walAutocheckpoint = boundedInteger('DB_WAL_AUTOCHECKPOINT_PAGES', 1000, 100, 100000);
const journalSizeLimit = boundedInteger('DB_JOURNAL_SIZE_LIMIT_MB', 64, 1, 4096) * 1024 * 1024;
const cacheSizeKiB = boundedInteger('DB_CACHE_MB', 20, 8, 512) * 1000;
db.exec(`PRAGMA busy_timeout = ${busyTimeout}; PRAGMA wal_autocheckpoint = ${walAutocheckpoint}; PRAGMA journal_size_limit = ${journalSizeLimit}; PRAGMA cache_size = -${cacheSizeKiB};`);
// FULL is deliberate: financial data durability on power loss takes priority over throughput.
db.exec('PRAGMA synchronous = FULL; PRAGMA temp_store = MEMORY;');

db.exec(`
CREATE TABLE IF NOT EXISTS backup_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file TEXT,
  size_bytes INTEGER,
  kind TEXT NOT NULL CHECK(kind IN ('auto', 'manual')),
  status TEXT NOT NULL CHECK(status IN ('ok', 'error')),
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  trade_name TEXT,
  rnc TEXT,
  address TEXT,
  city TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  currency TEXT NOT NULL DEFAULT 'DOP',
  regime TEXT DEFAULT 'Ordinario',
  invoice_terms TEXT DEFAULT 'Gracias por su compra.',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS role_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  description TEXT,
  permissions TEXT NOT NULL,
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(company_id, name)
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS closing_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  year INTEGER NOT NULL,
  month INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  closed_at TEXT,
  closed_by INTEGER REFERENCES users(id),
  reopened_at TEXT,
  reopened_by INTEGER REFERENCES users(id),
  UNIQUE(company_id, year, month)
);

CREATE TABLE IF NOT EXISTS taxes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  percentage REAL NOT NULL DEFAULT 0,
  type TEXT NOT NULL DEFAULT 'ITBIS',
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

-- Numeraciones: NCF / e-CF y numeración interna de documentos
CREATE TABLE IF NOT EXISTS number_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  doc_type TEXT NOT NULL,          -- invoice, credit_note, debit_note, quote, order, payment_in, payment_out, bill, purchase_order
  prefix TEXT NOT NULL DEFAULT '',
  digits INTEGER NOT NULL DEFAULT 8,
  next_number INTEGER NOT NULL DEFAULT 1,
  end_number INTEGER,
  valid_until TEXT,
  is_fiscal INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  is_client INTEGER NOT NULL DEFAULT 1,
  is_provider INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  id_type TEXT DEFAULT 'RNC',      -- RNC, Cédula, Pasaporte
  identification TEXT,
  email TEXT,
  phone TEXT,
  mobile TEXT,
  address TEXT,
  city TEXT,
  payment_term_days INTEGER NOT NULL DEFAULT 0,
  credit_limit REAL,
  default_template_id INTEGER,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS item_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  type TEXT NOT NULL DEFAULT 'product',   -- product, service
  name TEXT NOT NULL,
  reference TEXT,
  barcode TEXT,
  description TEXT,
  category_id INTEGER REFERENCES item_categories(id),
  unit TEXT DEFAULT 'Unidad',
  price REAL NOT NULL DEFAULT 0,
  price_includes_tax INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  tax_id INTEGER REFERENCES taxes(id),
  track_inventory INTEGER NOT NULL DEFAULT 1,
  quantity REAL NOT NULL DEFAULT 0,
  min_quantity REAL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  date TEXT NOT NULL,
  quantity REAL NOT NULL,              -- positivo entra, negativo sale
  unit_cost REAL NOT NULL DEFAULT 0,
  ref_type TEXT,                       -- sale, purchase, adjustment, credit_note
  ref_id INTEGER,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  code TEXT,
  dgii_type TEXT                       -- tipo de gasto 606 (01..11)
);

CREATE TABLE IF NOT EXISTS bank_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'bank',   -- bank, cash, credit_card
  bank_name TEXT,
  number TEXT,
  initial_balance REAL NOT NULL DEFAULT 0,
  initial_date TEXT,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS bank_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
  date TEXT NOT NULL,
  amount REAL NOT NULL,                -- positivo entrada, negativo salida
  description TEXT,
  ref_type TEXT,                       -- payment_in, payment_out, transfer, manual
  ref_id INTEGER,
  reconciled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Documentos de venta: factura, cotización, orden de venta, nota de crédito
CREATE TABLE IF NOT EXISTS sales_docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  doc_type TEXT NOT NULL,              -- invoice, quote, order, credit_note
  template_id INTEGER REFERENCES number_templates(id),
  number TEXT,                         -- NCF o número interno
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open', -- draft, open, closed, void
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  tax REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid REAL NOT NULL DEFAULT 0,        -- pagos + notas de crédito aplicadas
  related_id INTEGER,                  -- factura afectada (NC) o documento de origen
  income_type TEXT DEFAULT '01',       -- tipo de ingreso 607
  payment_method TEXT DEFAULT 'credit',
  seller TEXT,
  notes TEXT,
  terms TEXT,
  void_reason TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales_doc_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id INTEGER NOT NULL REFERENCES sales_docs(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id),
  description TEXT,
  quantity REAL NOT NULL DEFAULT 1,
  price REAL NOT NULL DEFAULT 0,
  discount_pct REAL NOT NULL DEFAULT 0,
  tax_id INTEGER REFERENCES taxes(id),
  tax_rate REAL NOT NULL DEFAULT 0,
  subtotal REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sales_invoice_remissions (
  invoice_id INTEGER NOT NULL REFERENCES sales_docs(id) ON DELETE CASCADE,
  remission_id INTEGER NOT NULL UNIQUE REFERENCES sales_docs(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(invoice_id, remission_id)
);

-- Documentos de compra: factura de proveedor, orden de compra, nota débito
CREATE TABLE IF NOT EXISTS purchase_docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  doc_type TEXT NOT NULL,              -- bill, purchase_order, debit_note
  template_id INTEGER REFERENCES number_templates(id),
  number TEXT,                         -- número interno
  ncf TEXT,                            -- NCF del proveedor
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  tax REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid REAL NOT NULL DEFAULT 0,
  itbis_withheld REAL NOT NULL DEFAULT 0,
  isr_withheld REAL NOT NULL DEFAULT 0,
  expense_type TEXT DEFAULT '02',      -- tipo de bienes y servicios 606
  related_id INTEGER,
  notes TEXT,
  void_reason TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_doc_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id INTEGER NOT NULL REFERENCES purchase_docs(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id),
  category_id INTEGER REFERENCES expense_categories(id),
  description TEXT,
  quantity REAL NOT NULL DEFAULT 1,
  price REAL NOT NULL DEFAULT 0,
  discount_pct REAL NOT NULL DEFAULT 0,
  tax_id INTEGER REFERENCES taxes(id),
  tax_rate REAL NOT NULL DEFAULT 0,
  subtotal REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0
);

-- Pagos recibidos (in) y pagos realizados (out)
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  direction TEXT NOT NULL,             -- in, out
  number TEXT,
  contact_id INTEGER REFERENCES contacts(id),
  account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
  date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash', -- cash, transfer, check, card, other
  amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open', -- open, void
  notes TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  sales_doc_id INTEGER REFERENCES sales_docs(id),
  purchase_doc_id INTEGER REFERENCES purchase_docs(id),
  category_id INTEGER REFERENCES expense_categories(id),
  description TEXT,
  amount REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sales_company ON sales_docs(company_id, doc_type, date);
CREATE INDEX IF NOT EXISTS idx_sales_related ON sales_docs(related_id, doc_type, status);
CREATE INDEX IF NOT EXISTS idx_purchase_company ON purchase_docs(company_id, doc_type, date);
CREATE INDEX IF NOT EXISTS idx_payments_company ON payments(company_id, direction, date);
CREATE INDEX IF NOT EXISTS idx_bank_tx ON bank_transactions(company_id, account_id, date);
CREATE INDEX IF NOT EXISTS idx_inv_mov ON inventory_movements(company_id, item_id);
`);

let txDepth = 0;
export function inTransaction() { return txDepth > 0; }
let commitHooks = [];
export function afterCommit(callback) {
  if (txDepth === 0) callback();
  else commitHooks.push(callback);
}
/** Transacción reentrante: las anidadas usan SAVEPOINT. */
export function tx(fn) {
  const sp = `sp${txDepth}`;
  const hookStart = commitHooks.length;
  db.exec(txDepth === 0 ? 'BEGIN' : `SAVEPOINT ${sp}`);
  txDepth++;
  try {
    const r = fn();
    txDepth--;
    db.exec(txDepth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
    if (txDepth === 0) {
      const hooks = commitHooks;
      commitHooks = [];
      for (const hook of hooks) { try { hook(); } catch { /* Los callbacks auxiliares no afectan la transacción confirmada. */ } }
    }
    return r;
  } catch (e) {
    txDepth--;
    commitHooks.splice(hookStart);
    db.exec(txDepth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw e;
  }
}

function measured(helper, sql, operation) {
  const started = process.hrtime.bigint();
  try { return operation(); }
  finally { recordSlowQuery(helper, sql, Number(process.hrtime.bigint() - started) / 1e6); }
}
export const all = (sql, ...p) => measured('all', sql, () => db.prepare(sql).all(...p));
export const get = (sql, ...p) => measured('get', sql, () => db.prepare(sql).get(...p));
export const run = (sql, ...p) => measured('run', sql, () => db.prepare(sql).run(...p));

export function insert(table, obj) {
  const keys = Object.keys(obj);
  const r = run(
    `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
    ...keys.map((k) => obj[k])
  );
  return Number(r.lastInsertRowid);
}

export function update(table, id, obj, companyId) {
  const keys = Object.keys(obj);
  if (!keys.length) return;
  run(
    `UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=? AND company_id=?`,
    ...keys.map((k) => obj[k]),
    id,
    companyId
  );
}

/** Datos iniciales de una empresa nueva (República Dominicana). */
export function seedCompany(companyId) {
  const t = (name, percentage, type, description) =>
    insert('taxes', { company_id: companyId, name, percentage, type, description });
  t('ITBIS 18%', 18, 'ITBIS', 'Impuesto general');
  t('ITBIS 16%', 16, 'ITBIS', 'Tasa reducida');
  t('Exento', 0, 'ITBIS', 'Bienes y servicios exentos');

  const nt = (o) => insert('number_templates', { company_id: companyId, digits: 8, next_number: 1, ...o });
  const end = 10000;
  const validUntil = `${new Date().getFullYear() + 1}-12-31`;
  nt({ name: 'Crédito fiscal (B01)', doc_type: 'invoice', prefix: 'B01', is_fiscal: 1, end_number: end, valid_until: validUntil });
  nt({ name: 'Consumo (B02)', doc_type: 'invoice', prefix: 'B02', is_fiscal: 1, is_default: 1, end_number: end, valid_until: validUntil });
  nt({ name: 'Régimen especial (B14)', doc_type: 'invoice', prefix: 'B14', is_fiscal: 1, end_number: end, valid_until: validUntil });
  nt({ name: 'Gubernamental (B15)', doc_type: 'invoice', prefix: 'B15', is_fiscal: 1, end_number: end, valid_until: validUntil });
  nt({ name: 'Factura sin comprobante fiscal', doc_type: 'invoice', prefix: 'FV-', digits: 6, is_fiscal: 0 });
  nt({ name: 'Nota de crédito (B04)', doc_type: 'credit_note', prefix: 'B04', is_fiscal: 1, is_default: 1, end_number: end, valid_until: validUntil });
  nt({ name: 'Cotizaciones', doc_type: 'quote', prefix: 'COT-', digits: 6, is_default: 1 });
  nt({ name: 'Órdenes de venta', doc_type: 'order', prefix: 'OV-', digits: 6, is_default: 1 });
  nt({ name: 'Recibos de caja', doc_type: 'payment_in', prefix: 'RC-', digits: 6, is_default: 1 });
  nt({ name: 'Comprobantes de egreso', doc_type: 'payment_out', prefix: 'CE-', digits: 6, is_default: 1 });
  nt({ name: 'Facturas de proveedor', doc_type: 'bill', prefix: 'FP-', digits: 6, is_default: 1 });
  nt({ name: 'Órdenes de compra', doc_type: 'purchase_order', prefix: 'OC-', digits: 6, is_default: 1 });
  nt({ name: 'Comprobante de compras (B11)', doc_type: 'bill_fiscal', prefix: 'B11', is_fiscal: 1, end_number: end, valid_until: validUntil });

  insert('bank_accounts', { company_id: companyId, name: 'Caja general', type: 'cash', initial_balance: 0 });
  insert('bank_accounts', { company_id: companyId, name: 'Cuenta corriente', type: 'bank', initial_balance: 0 });

  const cats = [
    ['Gastos de personal', '01'],
    ['Gastos por trabajos, suministros y servicios', '02'],
    ['Arrendamientos', '03'],
    ['Gastos de activos fijos', '04'],
    ['Gastos de representación', '05'],
    ['Otras deducciones admitidas', '06'],
    ['Gastos financieros', '07'],
    ['Gastos extraordinarios', '08'],
    ['Compras y gastos que forman parte del costo de venta', '09'],
    ['Adquisiciones de activos', '10'],
    ['Gastos de seguros', '11'],
  ];
  for (const [name, dgii_type] of cats) insert('expense_categories', { company_id: companyId, name, dgii_type, code: dgii_type });

  insert('item_categories', { company_id: companyId, name: 'General' });
  insert('contacts', {
    company_id: companyId,
    name: 'Consumidor final',
    id_type: 'Cédula',
    is_client: 1,
    is_provider: 0,
  });
}

/** Datos de demostración opcionales. */
export function seedDemo(companyId) {
  const tax18 = get('SELECT id FROM taxes WHERE company_id=? AND percentage=18', companyId).id;
  const exento = get('SELECT id FROM taxes WHERE company_id=? AND percentage=0', companyId).id;
  const cat = get('SELECT id FROM item_categories WHERE company_id=?', companyId).id;
  const c = (o) => insert('contacts', { company_id: companyId, is_client: 1, is_provider: 0, ...o });
  c({ name: 'Empresa de ejemplo 1', email: 'compras@example.invalid', city: 'Santo Domingo', payment_term_days: 30 });
  c({ name: 'Empresa de ejemplo 2', email: 'info@example.invalid', city: 'Santiago', payment_term_days: 15 });
  c({ name: 'Contacto de ejemplo', city: 'La Romana' });
  c({ name: 'Proveedor de ejemplo 1', is_client: 0, is_provider: 1, email: 'ventas@example.invalid', payment_term_days: 30 });
  c({ name: 'Proveedor de ejemplo 2', is_client: 0, is_provider: 1 });
  const i = (o) => insert('items', { company_id: companyId, category_id: cat, tax_id: tax18, ...o });
  i({ name: 'Laptop 14"', reference: 'LAP-14', price: 42000, cost: 33000, quantity: 0 });
  i({ name: 'Mouse inalámbrico', reference: 'MOU-01', price: 950, cost: 520, quantity: 0, min_quantity: 10 });
  i({ name: 'Monitor 24"', reference: 'MON-24', price: 11500, cost: 8200, quantity: 0, min_quantity: 3 });
  i({ name: 'Soporte técnico (hora)', reference: 'SRV-HR', type: 'service', track_inventory: 0, price: 2500, unit: 'Hora' });
  i({ name: 'Libro contable', reference: 'LIB-01', price: 600, cost: 350, tax_id: exento, quantity: 0 });
  // Existencias iniciales
  const date = new Date().toISOString().slice(0, 10);
  for (const [ref, qty] of [['LAP-14', 8], ['MOU-01', 40], ['MON-24', 12], ['LIB-01', 25]]) {
    const it = get('SELECT id, cost FROM items WHERE company_id=? AND reference=?', companyId, ref);
    insert('inventory_movements', { company_id: companyId, item_id: it.id, date, quantity: qty, unit_cost: it.cost, ref_type: 'adjustment', ref_id: 1, note: 'Cantidad inicial', warehouse_id: defaultWarehouse(companyId) });
    run('UPDATE items SET quantity=? WHERE id=?', qty, it.id);
  }
}

// ======================================================================
// v0.3 — almacenes, listas de precios, combos/variantes, centros de costo,
// recurrentes, e-CF y plantillas de impresión
// ======================================================================

export function addColumn(table, col, def) {
  const cols = all(`PRAGMA table_info(${table})`).map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

addColumn('sessions', 'expires_at', 'TEXT');
addColumn('companies', 'logo_pdf', 'TEXT');
addColumn('companies', 'ui_mode', "TEXT NOT NULL DEFAULT 'advanced'");
addColumn('companies', 'ui_mode_pending', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`CREATE TABLE IF NOT EXISTS tour_progress (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tour_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('new','in_progress','completed','skipped','dismissed')),
  step INTEGER NOT NULL DEFAULT 0 CHECK(step BETWEEN 0 AND 50),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, tour_id)
);`);
db.exec(`CREATE TABLE IF NOT EXISTS legal_acceptances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  accepted_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_legal_acceptances_user ON legal_acceptances(user_id, company_id, accepted_at DESC);
CREATE TABLE IF NOT EXISTS account_deletion_notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  days_before INTEGER NOT NULL,
  sent_at TEXT NOT NULL,
  UNIQUE(company_id, days_before)
);
`);
// Suscripción comercial: planes configurables y archivo de ciclos por empresa.
addColumn('sales_docs', 'created_at', "TEXT NOT NULL DEFAULT ''");
run("UPDATE sales_docs SET created_at=date WHERE created_at='' OR created_at IS NULL");
db.exec(`
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  max_invoices INTEGER,
  max_amount REAL,
  max_users INTEGER,
  price_usd REAL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  status TEXT NOT NULL DEFAULT 'active',
  cycle_anchor_day INTEGER NOT NULL,
  cycle_anchor_date TEXT NOT NULL,
  paid_until TEXT,
  grace_until TEXT,
  exceeded_at TEXT,
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS usage_cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  invoices INTEGER NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  closed_at TEXT,
  UNIQUE(company_id, start_date, end_date)
);
CREATE INDEX IF NOT EXISTS idx_usage_cycles_company ON usage_cycles(company_id, start_date DESC);
CREATE TABLE IF NOT EXISTS platform_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
  plan_id INTEGER NOT NULL REFERENCES plans(id), amount_usd REAL NOT NULL, paid_at TEXT NOT NULL,
  period_start TEXT NOT NULL, period_end TEXT NOT NULL, method TEXT, reference TEXT, note TEXT,
  recorded_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_platform_payments_company ON platform_payments(company_id, paid_at DESC);
`);
addColumn('plans', 'max_users', 'INTEGER');
run("UPDATE plans SET max_users=CASE code WHEN 'free' THEN 2 WHEN 'basic' THEN 5 WHEN 'pro' THEN 15 ELSE NULL END WHERE max_users IS NULL AND code<>'custom'");
db.exec(`
CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS payment_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  amount_usd REAL NOT NULL,
  paid_at TEXT NOT NULL,
  reference TEXT,
  proof TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payment_reports_company ON payment_reports(company_id, status);
CREATE TABLE IF NOT EXISTS subscription_notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  period_key TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  UNIQUE(company_id, kind, period_key)
);
CREATE TABLE IF NOT EXISTS subscription_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL UNIQUE REFERENCES platform_payments(id) ON DELETE CASCADE,
  receipt_number TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS user_notifications_read (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_id TEXT NOT NULL,
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, notification_id)
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 20 AND 600),
  display_name TEXT NOT NULL,
  display_role TEXT,
  show_company INTEGER NOT NULL DEFAULT 0 CHECK(show_company IN (0,1)),
  company_label TEXT,
  consent_public INTEGER NOT NULL DEFAULT 1 CHECK(consent_public=1),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','hidden')),
  admin_note TEXT,
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reviews_status_created ON reviews(status, created_at DESC);
CREATE TABLE IF NOT EXISTS review_prompts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK(state IN ('snoozed','dismissed')),
  until TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
addColumn('payment_reports', 'platform_payment_id', 'INTEGER REFERENCES platform_payments(id)');
addColumn('subscriptions', 'closing_at', 'TEXT');
addColumn('plans', 'max_users', 'INTEGER');
addColumn('subscriptions', 'deletion_due_at', 'TEXT');
const initialPlans = [
  ['free', 'Gratis', 100, 500000, 0, 0], ['basic', 'Básico', 1000, 3000000, 25, 1],
  ['pro', 'Profesional', 2000, 7000000, 100, 2], ['advanced', 'Avanzado', null, 12000000, 300, 3],
  ['custom', 'Personalizado', null, null, null, 4],
];
for (const [code, name, max_invoices, max_amount, price_usd, sort_order] of initialPlans) {
  const max_users = ({ free: 2, basic: 5, pro: 15 })[code] ?? null;
  if (!get('SELECT id FROM plans WHERE code=?', code)) insert('plans', { code, name, max_invoices, max_amount, max_users, price_usd, sort_order, active: 1 });
}
run("UPDATE plans SET max_users=CASE code WHEN 'free' THEN 2 WHEN 'basic' THEN 5 WHEN 'pro' THEN 15 ELSE NULL END WHERE max_users IS NULL AND code<>'custom'");
run(`INSERT OR IGNORE INTO subscriptions (company_id, plan_id, status, cycle_anchor_day, cycle_anchor_date)
  SELECT c.id, p.id, 'active', CAST(strftime('%d', c.created_at) AS INTEGER), date(c.created_at)
  FROM companies c CROSS JOIN plans p WHERE p.code='free'`);
addColumn('sessions', 'mfa_verified_at', 'TEXT');
addColumn('users', 'profile_id', 'INTEGER REFERENCES role_profiles(id)');
addColumn('users', 'email_verified_at', 'TEXT');
addColumn('users', 'email_verification_token_hash', 'TEXT');
addColumn('users', 'email_verification_expires_at', 'TEXT');
// Los usuarios ya existentes se consideran verificados al activar la función.
run("UPDATE users SET email_verified_at=datetime('now') WHERE email_verified_at IS NULL AND email_verification_token_hash IS NULL");
db.exec(`CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, created_at);`);
// Las sesiones anteriores estaban en claro y se invalidan durante esta migración.
if (!all('PRAGMA table_info(sessions)').some((c) => c.name === 'token_hash')) {
  db.exec('DELETE FROM sessions');
  addColumn('sessions', 'token_hash', 'TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash)');
}
// Sesiones anteriores al vencimiento: vigencia de 12 h desde el arranque; se eliminan las ya vencidas
run("UPDATE sessions SET expires_at=strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+12 hours') WHERE expires_at IS NULL");
run("DELETE FROM sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')");

db.exec(`
CREATE TABLE IF NOT EXISTS user_mfa (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc TEXT NOT NULL,
  enabled_at TEXT,
  last_used_step INTEGER
);
CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS mfa_login_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS platform_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  target_company_id INTEGER REFERENCES companies(id),
  detail TEXT NOT NULL DEFAULT '{}',
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS support_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','waiting_customer','resolved','closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_message_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_type TEXT NOT NULL CHECK(author_type IN ('customer','platform')),
  author_user_id INTEGER REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_company ON support_tickets(company_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_platform_audit_created ON platform_audit(created_at);
`);
db.exec(`CREATE TABLE IF NOT EXISTS user_invitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_user_invitations_user ON user_invitations(user_id, created_at);
CREATE TABLE IF NOT EXISTS company_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  actor_user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_company_events_company ON company_events(company_id, created_at DESC);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  address TEXT,
  notes TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS onboarding_state (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT '{}',
  completed INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS import_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id), kind TEXT NOT NULL, filename TEXT,
  rows_ok INTEGER NOT NULL DEFAULT 0, rows_skipped INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'applied', created_at TEXT NOT NULL DEFAULT (datetime('now')), undone_at TEXT,
  errors_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS import_batch_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  table_name TEXT NOT NULL, record_id INTEGER NOT NULL, action TEXT NOT NULL DEFAULT 'created', before_json TEXT
);
CREATE TABLE IF NOT EXISTS inventory_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  number TEXT NOT NULL,
  date TEXT NOT NULL,
  reason TEXT NOT NULL,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(company_id, number)
);
CREATE TABLE IF NOT EXISTS inventory_adjustment_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  adjustment_id INTEGER NOT NULL REFERENCES inventory_adjustments(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  system_qty REAL NOT NULL,
  counted_qty REAL NOT NULL,
  diff_qty REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  total_cost REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS price_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'value',      -- value: precio fijo por ítem; percentage: % sobre el precio general
  percentage REAL NOT NULL DEFAULT 0,      -- positivo = descuento, negativo = recargo
  is_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS price_list_items (
  list_id INTEGER NOT NULL REFERENCES price_lists(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  price REAL NOT NULL,
  PRIMARY KEY (list_id, item_id)
);
CREATE TABLE IF NOT EXISTS item_price_tiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  min_quantity REAL NOT NULL CHECK(min_quantity > 0),
  max_quantity REAL CHECK(max_quantity IS NULL OR max_quantity >= min_quantity),
  price REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(item_id, min_quantity)
);
CREATE INDEX IF NOT EXISTS idx_item_price_tiers_item ON item_price_tiers(item_id);
CREATE TABLE IF NOT EXISTS item_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  item_id INTEGER NOT NULL UNIQUE REFERENCES items(id) ON DELETE CASCADE,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kit_components (
  kit_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  quantity REAL NOT NULL DEFAULT 1,
  PRIMARY KEY (kit_id, item_id)
);
CREATE TABLE IF NOT EXISTS variant_attributes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS cost_centers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  code TEXT,
  name TEXT NOT NULL,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS recurring_docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  kind TEXT NOT NULL,                      -- invoice, payment_out
  name TEXT,
  contact_id INTEGER REFERENCES contacts(id),
  template_id INTEGER REFERENCES number_templates(id),
  account_id INTEGER REFERENCES bank_accounts(id),
  frequency_unit TEXT NOT NULL DEFAULT 'month',  -- day, week, month, year
  frequency_every INTEGER NOT NULL DEFAULT 1,
  start_date TEXT NOT NULL,
  end_date TEXT,
  next_date TEXT NOT NULL,
  payment_term_days INTEGER NOT NULL DEFAULT 0,
  generate_as TEXT NOT NULL DEFAULT 'open',      -- open, draft
  data TEXT NOT NULL DEFAULT '{}',               -- líneas, notas, lista de precios, almacén, centro de costo…
  active INTEGER NOT NULL DEFAULT 1,
  last_error TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ecf_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  sales_doc_id INTEGER NOT NULL REFERENCES sales_docs(id),
  event TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

addColumn('inventory_movements', 'warehouse_id', 'INTEGER REFERENCES warehouses(id)');
addColumn('sales_doc_lines', 'remission_line_id', 'INTEGER REFERENCES sales_doc_lines(id)');
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_invoice_remission_line ON sales_doc_lines(remission_line_id) WHERE remission_line_id IS NOT NULL`);
for (const t of ['sales_docs', 'purchase_docs']) {
  addColumn(t, 'warehouse_id', 'INTEGER REFERENCES warehouses(id)');
  addColumn(t, 'cost_center_id', 'INTEGER REFERENCES cost_centers(id)');
  addColumn(t, 'recurring_id', 'INTEGER');
}
addColumn('sales_docs', 'price_list_id', 'INTEGER REFERENCES price_lists(id)');
addColumn('sales_docs', 'ecf_status', 'TEXT');
addColumn('sales_docs', 'ecf_security_code', 'TEXT');
addColumn('sales_docs', 'ecf_signed_at', 'TEXT');
addColumn('sales_docs', 'ecf_track_id', 'TEXT');
addColumn('sales_docs', 'ecf_xml', 'TEXT');
addColumn('payments', 'cost_center_id', 'INTEGER REFERENCES cost_centers(id)');
addColumn('payments', 'recurring_id', 'INTEGER');
addColumn('items', 'parent_id', 'INTEGER REFERENCES items(id)');
addColumn('items', 'variant_label', 'TEXT');
addColumn('items', 'has_variants', 'INTEGER NOT NULL DEFAULT 0');
addColumn('items', 'allow_negative', 'INTEGER NOT NULL DEFAULT 1');
addColumn('items', 'thumb', 'TEXT');
addColumn('item_price_tiers', 'max_quantity', 'REAL');
addColumn('contacts', 'price_list_id', 'INTEGER REFERENCES price_lists(id)');
addColumn('contacts', 'system_key', 'TEXT');
addColumn('contacts', 'grace_days', 'INTEGER NOT NULL DEFAULT 0');
addColumn('contacts', 'block_on_overdue', 'INTEGER NOT NULL DEFAULT 0');
addColumn('companies', 'logo', 'TEXT');
addColumn('companies', 'print_settings', 'TEXT');
addColumn('companies', 'ecf_settings', 'TEXT');
addColumn('companies', 'ecf_wizard', 'TEXT');
// Servicios web del receptor e-CF (semillas/tokens de autenticación y comprobantes recibidos)
db.exec(`
CREATE TABLE IF NOT EXISTS ecf_receiver_auth (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  kind TEXT NOT NULL,               -- seed, token
  value TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ecf_received (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  rnc_emisor TEXT NOT NULL,
  name_emisor TEXT,
  encf TEXT NOT NULL,
  date TEXT,
  total REAL,
  xml TEXT NOT NULL,
  ack_xml TEXT,
  status TEXT NOT NULL DEFAULT 'received',   -- received, approved
  purchase_doc_id INTEGER,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (company_id, rnc_emisor, encf)
);
`);
addColumn('ecf_receiver_auth', 'signer_rnc', 'TEXT'); // RNC del certificado que firmó la semilla (el token queda atado a ese contribuyente)

db.exec(`
CREATE TABLE IF NOT EXISTS pos_registers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), name TEXT NOT NULL,
  warehouse_id INTEGER REFERENCES warehouses(id), cash_account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
  card_account_id INTEGER REFERENCES bank_accounts(id), transfer_account_id INTEGER REFERENCES bank_accounts(id),
  template_id INTEGER REFERENCES number_templates(id), default_contact_id INTEGER REFERENCES contacts(id),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pos_shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), register_id INTEGER NOT NULL REFERENCES pos_registers(id),
  user_id INTEGER NOT NULL REFERENCES users(id), opened_at TEXT NOT NULL DEFAULT (datetime('now')), opening_amount REAL NOT NULL DEFAULT 0,
  closed_at TEXT, closed_by INTEGER REFERENCES users(id), expected_cash REAL, counted_cash REAL, difference REAL,
  status TEXT NOT NULL DEFAULT 'open', notes TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_open_user ON pos_shifts(company_id, register_id, user_id) WHERE status='open';
CREATE TABLE IF NOT EXISTS pos_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL UNIQUE REFERENCES companies(id),
  max_discount_pct REAL NOT NULL DEFAULT 10, allow_price_edit INTEGER NOT NULL DEFAULT 0, pin_returns INTEGER NOT NULL DEFAULT 0,
  allow_credit INTEGER NOT NULL DEFAULT 0, tip_pct REAL NOT NULL DEFAULT 0, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS pos_promotions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'percent',            -- percent: % de descuento; bogo: lleva N, paga M
  percent REAL NOT NULL DEFAULT 0, buy_qty REAL NOT NULL DEFAULT 0, pay_qty REAL NOT NULL DEFAULT 0,
  item_id INTEGER REFERENCES items(id), category_id INTEGER REFERENCES item_categories(id),  -- ambos vacíos: todos los productos
  starts_on TEXT, ends_on TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pos_promos_company ON pos_promotions(company_id, active);
CREATE TABLE IF NOT EXISTS pos_pins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  secret TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pos_authorizations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), shift_id INTEGER REFERENCES pos_shifts(id),
  user_id INTEGER NOT NULL REFERENCES users(id), supervisor_id INTEGER NOT NULL REFERENCES users(id), action TEXT NOT NULL, detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pos_held_sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), register_id INTEGER NOT NULL REFERENCES pos_registers(id),
  user_id INTEGER NOT NULL REFERENCES users(id), label TEXT, payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pos_held_register ON pos_held_sales(company_id, register_id);
CREATE TABLE IF NOT EXISTS pos_cash_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), shift_id INTEGER NOT NULL REFERENCES pos_shifts(id),
  type TEXT NOT NULL, amount REAL NOT NULL, reason TEXT, bank_transaction_id INTEGER REFERENCES bank_transactions(id),
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
addColumn('sales_docs', 'shift_id', 'INTEGER REFERENCES pos_shifts(id)');
addColumn('sales_docs', 'cash_tendered', 'REAL');
addColumn('payments', 'shift_id', 'INTEGER REFERENCES pos_shifts(id)');
addColumn('payments', 'kind', "TEXT DEFAULT 'normal'");

db.exec(`
CREATE TABLE IF NOT EXISTS advance_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  sales_doc_id INTEGER REFERENCES sales_docs(id),
  purchase_doc_id INTEGER REFERENCES purchase_docs(id),
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_advance_apps_payment ON advance_applications(payment_id);
`);

// v0.4 — tipos de impuesto, impuestos múltiples por línea y retenciones
addColumn('taxes', 'creditable', 'INTEGER NOT NULL DEFAULT 1');
addColumn('taxes', 'sales_account_id', 'INTEGER');
addColumn('taxes', 'purchase_account_id', 'INTEGER');
addColumn('items', 'tax_ids', 'TEXT');
for (const t of ['sales_doc_lines', 'purchase_doc_lines']) addColumn(t, 'taxes', 'TEXT');
for (const t of ['sales_docs', 'purchase_docs']) {
  addColumn(t, 'itbis', 'REAL');
  addColumn(t, 'isc', 'REAL NOT NULL DEFAULT 0');
  addColumn(t, 'tip', 'REAL NOT NULL DEFAULT 0');
  addColumn(t, 'other_tax', 'REAL NOT NULL DEFAULT 0');
}
addColumn('purchase_docs', 'itbis_to_cost', 'REAL NOT NULL DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS catalog_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  key TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (company_id, key)
);
CREATE TABLE IF NOT EXISTS retentions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  type TEXT NOT NULL,                 -- ITBIS, ISR
  percentage REAL NOT NULL DEFAULT 0,
  description TEXT,
  account_id INTEGER,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS doc_retentions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_kind TEXT NOT NULL,             -- sales, purchase
  doc_id INTEGER NOT NULL,
  retention_id INTEGER REFERENCES retentions(id),
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  percentage REAL NOT NULL DEFAULT 0,
  base REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_doc_ret ON doc_retentions(doc_kind, doc_id);
`);
// ITBIS de documentos anteriores = impuesto total (antes solo existía ITBIS)
run('UPDATE sales_docs SET itbis = tax WHERE itbis IS NULL');
run('UPDATE purchase_docs SET itbis = tax WHERE itbis IS NULL');

export const TAX_TYPES = ['ITBIS', 'ISC', 'Propina legal', 'Exento', 'No facturable', 'CDT', 'Otro'];

// Ley 30-26 (18/06/2026), calendario oficial de la DGII (Aviso 10-26): retenciones por pagos al exterior, vigentes desde el 01/07/2026.
const LEY_30_26_RETENTIONS = [
  ['Pagos al exterior: regalías y derechos', 'ISR', 15, 'Ley 30-26, art. 21 (vigente desde 01/07/2026). Pago único y definitivo.'],
  ['Pagos al exterior: licencias de software, publicidad en línea y almacenamiento de datos', 'ISR', 15,
    'Ley 30-26, art. 22 (vigente desde 01/07/2026). Pago único y definitivo. No aplica a la compra definitiva de software con traspaso de propiedad.'],
];

// Ley 30-26, art. 309 del Código Tributario (nuevas tasas desde el 01/07/2026, según fuentes secundarias; confirmar con la DGII).
// Se agregan como entradas nuevas: las de 10 % existentes no se tocan (siguen sirviendo para documentos anteriores al cambio).
const LEY_30_26_ART_309_RETENTIONS = [
  ['Alquileres de personas físicas (Ley 30-26)', 'ISR', 15, 'Art. 309 CT modificado por la Ley 30-26. Pago único y definitivo. Desde 01/07/2026; sustituye al 10 %.'],
  ['Honorarios por servicios de personas físicas (Ley 30-26)', 'ISR', 15, 'Art. 309 CT modificado por la Ley 30-26. Pago a cuenta sobre el monto bruto antes de ITBIS. Desde 01/07/2026; sustituye al 10 %.'],
  ['Otras rentas (Ley 30-26)', 'ISR', 15, 'Art. 309 CT modificado por la Ley 30-26. Pago a cuenta. Desde 01/07/2026; verificar el alcance con la DGII.'],
];
// Servicios técnicos y manuales de personas físicas (obreros, maestros de obra, plomeros, electricistas): 3 % del monto bruto,
// equivalente al 15 % de la renta neta presunta según las fuentes consultadas por el cliente (secundarias; verificar con la DGII o el contador).
const LEY_30_26_SERVICIOS_TECNICOS = [
  ['Servicios técnicos y manuales de personas físicas (Ley 30-26)', 'ISR', 3,
    'Obreros y oficios independientes sin nómina. 3 % sobre el monto antes de ITBIS; se declara en el IR-17. Con comprobante de compras a proveedores informales (B11) se retiene además el 100 % del ITBIS. Los asalariados en nómina se rigen por la escala del IR-3, no por esta retención. Verificar con la DGII o el contador.'],
];
// ISC de cigarrillos electrónicos y vapeadores (Ley 30-26, art. 43): ad valorem sobre el precio de venta al por menor.
const LEY_30_26_TAXES = [
  ['ISC Cigarrillos electrónicos y vapeadores', 'ISC', 55, 0, 'Ley 30-26, art. 43: 55 % sobre el precio de venta al por menor (ad valorem). Verificar con la DGII.'],
];

/** Aplica una sola vez por empresa un lote de altas al catálogo estándar (si el usuario las borra después, no se vuelven a crear). */
function applyCatalogUpdate(cid, key, apply) {
  if (get('SELECT 1 FROM catalog_updates WHERE company_id=? AND key=?', cid, key)) return;
  apply();
  run('INSERT INTO catalog_updates (company_id, key) VALUES (?, ?)', cid, key);
}

const RETENTIONS = [
  ['Retención ITBIS 30%', 'ITBIS', 30, 'Servicios de persona jurídica (Norma 02-05)'],
  ['Retención ITBIS 75%', 'ITBIS', 75, 'Servicios profesionales de persona física'],
  ['Retención ITBIS 100%', 'ITBIS', 100, 'Proveedores informales, seguridad, limpieza, transporte de carga'],
  ['Alquileres', 'ISR', 10, null],
  ['Honorarios por servicios', 'ISR', 10, null],
  ['Otras rentas', 'ISR', 10, null],
  ['Otras rentas (rentas presuntas)', 'ISR', 2, null],
  ['Intereses pagados a personas jurídicas residentes', 'ISR', 10, null],
  ['Intereses pagados a personas físicas residentes', 'ISR', 10, null],
  ['Retención por proveedores del Estado', 'ISR', 5, null],
  ['Juegos telefónicos', 'ISR', 5, null],
  ['Pagos al exterior', 'ISR', 27, 'Retención total de ISR por pagos al exterior por concepto de servicios'],
];

/** Valores externos que ensureDefaults y sus ayudantes siembran en cada empresa. */
export function defaultsSeedData() {
  return {
    systemProfiles: SYSTEM_PROFILES,
    taxTypes: TAX_TYPES,
    retentions: RETENTIONS,
    ley3026Retentions: LEY_30_26_RETENTIONS,
    ley3026Art309Retentions: LEY_30_26_ART_309_RETENTIONS,
    ley3026TechnicalServices: LEY_30_26_SERVICIOS_TECNICOS,
    ley3026Taxes: LEY_30_26_TAXES,
    helperFunctions: { applyCatalogUpdate: applyCatalogUpdate.toString() },
  };
}

// Registro de propiedad, planta y equipo. Las cuentas apuntan al catálogo contable `accounts`.
db.exec(`
CREATE TABLE IF NOT EXISTS fixed_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  code TEXT,
  category TEXT NOT NULL DEFAULT '2',
  purchase_date TEXT NOT NULL,
  purchase_cost REAL NOT NULL,
  residual_value REAL NOT NULL DEFAULT 0,
  useful_life_months INTEGER NOT NULL DEFAULT 48,
  depreciated_amount REAL NOT NULL DEFAULT 0,
  asset_account_id INTEGER REFERENCES accounts(id),
  depreciation_account_id INTEGER REFERENCES accounts(id),
  expense_account_id INTEGER REFERENCES accounts(id),
  depreciation_method TEXT NOT NULL DEFAULT 'fiscal',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fixed_assets_company ON fixed_assets(company_id, status, purchase_date);
`);

// Cover high-volume lookups used by dashboard, contact balances, document details,
// inventory reports and accounting. These are idempotent migrations for existing DBs.
db.exec(`
CREATE INDEX IF NOT EXISTS idx_sales_contact_status ON sales_docs(company_id, contact_id, doc_type, status);
CREATE INDEX IF NOT EXISTS idx_sales_status_due ON sales_docs(company_id, status, doc_type, due_date);
CREATE INDEX IF NOT EXISTS idx_sales_usage ON sales_docs(company_id, doc_type, status, created_at);
CREATE INDEX IF NOT EXISTS idx_purchase_contact_status ON purchase_docs(company_id, contact_id, doc_type, status);
CREATE INDEX IF NOT EXISTS idx_purchase_status_due ON purchase_docs(company_id, status, doc_type, due_date);
CREATE INDEX IF NOT EXISTS idx_sales_lines_doc ON sales_doc_lines(doc_id);
CREATE INDEX IF NOT EXISTS idx_purchase_lines_doc ON purchase_doc_lines(doc_id);
CREATE INDEX IF NOT EXISTS idx_inventory_item_warehouse ON inventory_movements(company_id, item_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_payments_contact_status ON payments(company_id, contact_id, status, date);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_payment ON payment_allocations(payment_id);
CREATE INDEX IF NOT EXISTS idx_bank_transactions_account ON bank_transactions(company_id, account_id, date);
CREATE TABLE IF NOT EXISTS activity_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL, module TEXT, user_id INTEGER, occurred_at TEXT NOT NULL,
  dedupe_key TEXT, meta TEXT CHECK(meta IS NULL OR length(CAST(meta AS BLOB)) <= 500),
  UNIQUE(company_id, dedupe_key)
);
CREATE TABLE IF NOT EXISTS analytics_meta (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER, key TEXT NOT NULL UNIQUE, value TEXT NOT NULL);
INSERT OR IGNORE INTO analytics_meta(company_id,key,value) VALUES(NULL,'instrumented_since',date('now','-4 hours'));
CREATE INDEX IF NOT EXISTS idx_activity_events_company_date ON activity_events(company_id, occurred_at);
CREATE TABLE IF NOT EXISTS company_activity_daily (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE, day TEXT NOT NULL,
  ops_count INTEGER NOT NULL DEFAULT 0, significant_ops INTEGER NOT NULL DEFAULT 0, modules_mask INTEGER NOT NULL DEFAULT 0,
  UNIQUE(company_id, day)
);
CREATE INDEX IF NOT EXISTS idx_activity_daily_day ON company_activity_daily(day, company_id);
CREATE TABLE IF NOT EXISTS company_health (
  id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE, lifecycle_stage TEXT,
  activity_state TEXT, registered_at TEXT, configured_at TEXT, activated_at TEXT, first_significant_at TEXT,
  last_significant_at TEXT, last_user_login_at TEXT, active_days_30 INTEGER NOT NULL DEFAULT 0,
  median_gap_days REAL, trend TEXT, computed_at TEXT, reasons TEXT
);
CREATE TABLE IF NOT EXISTS retention_settings (
  id INTEGER PRIMARY KEY CHECK(id=1), thresholds TEXT NOT NULL, cadence_factor REAL NOT NULL DEFAULT 2.5,
  recurring_min_active_days INTEGER NOT NULL DEFAULT 4, eval_frequency_hours INTEGER NOT NULL DEFAULT 24,
  max_contacts_per_90_days INTEGER NOT NULL DEFAULT 2, auto_send_enabled INTEGER NOT NULL DEFAULT 0,
  suspension_review_enabled INTEGER NOT NULL DEFAULT 0, storage_policy TEXT NOT NULL DEFAULT '',
  updated_by INTEGER, updated_at TEXT
);
INSERT OR IGNORE INTO retention_settings(id,thresholds) VALUES(1,'{"follow_up":7,"at_risk":15,"inactive":30,"prolonged_inactive":60}');
CREATE TABLE IF NOT EXISTS retention_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', due_at TEXT, note TEXT, created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT);
CREATE INDEX IF NOT EXISTS idx_retention_tasks_state ON retention_tasks(company_id,status,due_at);
CREATE TABLE IF NOT EXISTS retention_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER, key TEXT NOT NULL UNIQUE, subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS retention_contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE, template_key TEXT NOT NULL, sent_at TEXT NOT NULL, sent_by INTEGER, channel TEXT);
CREATE INDEX IF NOT EXISTS idx_retention_contacts_company_date ON retention_contacts(company_id,sent_at);
CREATE TABLE IF NOT EXISTS company_comm_prefs (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE, marketing_opt_out INTEGER NOT NULL DEFAULT 0, opted_out_at TEXT);
CREATE TABLE IF NOT EXISTS resource_usage_daily (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE, day TEXT NOT NULL, rows_total INTEGER, docs_total INTEGER, attachments_bytes INTEGER, db_bytes_estimated INTEGER, ops_30d INTEGER, UNIQUE(company_id,day));
CREATE INDEX IF NOT EXISTS idx_resource_daily_company_day ON resource_usage_daily(company_id,day);
CREATE TABLE IF NOT EXISTS customer_payment_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  doc_id INTEGER NOT NULL REFERENCES sales_docs(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  amount REAL NOT NULL,
  bank_name TEXT,
  reference TEXT NOT NULL,
  date TEXT NOT NULL,
  notes TEXT,
  receipt_img TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_customer_payment_reports ON customer_payment_reports(company_id, doc_id);
CREATE INDEX IF NOT EXISTS idx_customer_payment_reports_status ON customer_payment_reports(company_id, status);
ANALYZE;
PRAGMA optimize;
`);

// El esquema de módulos pertenece a las migraciones 9, 10 y 11. Solo las bases recién creadas
// reciben aquí el mismo esquema; las existentes esperan el respaldo de runMigrations.
if (freshDatabase) {
  MIGRATIONS.find((m) => m.id === 9).up(db);
  MIGRATIONS.find((m) => m.id === 10).up(db);
  MIGRATIONS.find((m) => m.id === 11).up(db);
  MIGRATIONS.find((m) => m.id === 12).up(db);
  MIGRATIONS.find((m) => m.id === 13).up(db);
  MIGRATIONS.find((m) => m.id === 14).up(db);
  MIGRATIONS.find((m) => m.id === 15).up(db);
  MIGRATIONS.find((m) => m.id === 16).up(db);
  MIGRATIONS.find((m) => m.id === 17).up(db);
  MIGRATIONS.find((m) => m.id === 18).up(db);
}

// Índices de rendimiento (PM-D1). Adicionales al conjunto histórico; todos son no únicos e idempotentes.
db.exec(`
CREATE INDEX IF NOT EXISTS idx_items_company_active_name ON items(company_id, active, name);
CREATE INDEX IF NOT EXISTS idx_items_company_reference ON items(company_id, reference);
CREATE INDEX IF NOT EXISTS idx_items_company_barcode ON items(company_id, barcode);
CREATE INDEX IF NOT EXISTS idx_items_parent ON items(parent_id);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
CREATE INDEX IF NOT EXISTS idx_contacts_company_name ON contacts(company_id, name);
CREATE INDEX IF NOT EXISTS idx_contacts_company_identification ON contacts(company_id, identification);
CREATE INDEX IF NOT EXISTS idx_contacts_company_system_key ON contacts(company_id, system_key);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_sales_doc ON payment_allocations(sales_doc_id);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_purchase_doc ON payment_allocations(purchase_doc_id);
CREATE INDEX IF NOT EXISTS idx_advance_applications_sales_doc ON advance_applications(sales_doc_id);
CREATE INDEX IF NOT EXISTS idx_advance_applications_purchase_doc ON advance_applications(purchase_doc_id);
CREATE INDEX IF NOT EXISTS idx_advance_applications_company ON advance_applications(company_id);
CREATE INDEX IF NOT EXISTS idx_sales_docs_contact ON sales_docs(contact_id);
CREATE INDEX IF NOT EXISTS idx_purchase_docs_contact ON purchase_docs(contact_id);
CREATE INDEX IF NOT EXISTS idx_purchase_docs_related ON purchase_docs(related_id);
CREATE INDEX IF NOT EXISTS idx_sales_docs_recurring ON sales_docs(recurring_id) WHERE recurring_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_recurring ON payments(recurring_id) WHERE recurring_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_docs_company_number ON sales_docs(company_id, number);
CREATE INDEX IF NOT EXISTS idx_purchase_docs_company_contact_ncf ON purchase_docs(company_id, contact_id, ncf);
CREATE INDEX IF NOT EXISTS idx_purchase_doc_lines_item ON purchase_doc_lines(item_id);
CREATE INDEX IF NOT EXISTS idx_bank_transactions_account_id ON bank_transactions(account_id);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_warehouse ON inventory_movements(warehouse_id);
CREATE INDEX IF NOT EXISTS idx_sales_doc_lines_item ON sales_doc_lines(item_id);
`);

// journal_lines is initialized by ledger.js after db.js has finished evaluating.
export function ensurePmD1JournalLineIndex() {
  if (get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='journal_lines'"))
    db.exec('CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id)');
}
ensurePmD1JournalLineIndex();

/** Datos por defecto añadidos en v0.3 (idempotente; también migra empresas existentes). */
export function ensureDefaults(cid) {
  for (const { name, description, permissions } of SYSTEM_PROFILES) {
    const existing = get('SELECT id FROM role_profiles WHERE company_id=? AND name=?', cid, name);
    if (existing) {
      if (name === 'Administrador' || name === 'Usuario (acceso completo)')
        run('UPDATE role_profiles SET permissions=?, description=?, is_system=1 WHERE id=?', JSON.stringify(permissions), description, existing.id);
    } else insert('role_profiles', { company_id: cid, name, description, permissions: JSON.stringify(permissions), is_system: 1 });
  }
  const idFor = (name) => get('SELECT id FROM role_profiles WHERE company_id=? AND name=?', cid, name)?.id;
  run("UPDATE users SET profile_id=? WHERE company_id=? AND role='cashier' AND profile_id IS NULL", idFor('Cajero'), cid);
  run("UPDATE users SET profile_id=? WHERE company_id=? AND role='user' AND profile_id IS NULL", idFor('Usuario (acceso completo)'), cid);
  run("UPDATE users SET profile_id=? WHERE company_id=? AND role='admin' AND profile_id IS NULL", idFor('Administrador'), cid);
  let wh = get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', cid);
  if (!wh) wh = { id: insert('warehouses', { company_id: cid, name: 'Principal', is_default: 1 }) };
  run('UPDATE inventory_movements SET warehouse_id=? WHERE company_id=? AND warehouse_id IS NULL', wh.id, cid);
  if (!get('SELECT 1 FROM price_lists WHERE company_id=?', cid))
    insert('price_lists', { company_id: cid, name: 'General', type: 'value', is_default: 1 });
  const validUntil = `${new Date().getFullYear() + 1}-12-31`;
  const tpl = (o) => {
    if (!get('SELECT 1 FROM number_templates WHERE company_id=? AND doc_type=? AND prefix=?', cid, o.doc_type, o.prefix))
      insert('number_templates', { company_id: cid, digits: 8, next_number: 1, ...o });
  };
  tpl({ name: 'Conduces', doc_type: 'remission', prefix: 'CD-', digits: 6, is_default: 1 });
  tpl({ name: 'Traslados de almacén', doc_type: 'transfer', prefix: 'TR-', digits: 6, is_default: 1 });
  tpl({ name: 'Órdenes de servicio técnico', doc_type: 'service_order', prefix: 'OS-', digits: 6, is_default: 1 });
  tpl({ name: 'Gastos menores (B13)', doc_type: 'minor_expense', prefix: 'B13', is_fiscal: 1, is_default: 1, end_number: 10000, valid_until: validUntil });
  tpl({ name: 'Nota de débito (B03)', doc_type: 'sales_debit_note', prefix: 'B03', is_fiscal: 1, is_default: 1, end_number: 10000, valid_until: validUntil });
  // Comprobantes fiscales electrónicos (inactivos hasta habilitar e-CF)
  const ecf = [
    ['invoice', 'E31', 'Crédito fiscal electrónica (E31)'], ['invoice', 'E32', 'Consumo electrónica (E32)'],
    ['invoice', 'E44', 'Régimen especial electrónica (E44)'], ['invoice', 'E45', 'Gubernamental electrónica (E45)'],
    ['credit_note', 'E34', 'Nota de crédito electrónica (E34)'],
    ['sales_debit_note', 'E33', 'Nota de débito electrónica (E33)'],
  ];
  for (const [doc_type, prefix, name] of ecf)
    tpl({ name, doc_type, prefix, digits: 10, is_fiscal: 1, active: 0, end_number: 10000000, valid_until: validUntil });
  // Impuestos (v0.4)
  run(`UPDATE taxes SET type='Exento' WHERE company_id=? AND type='ITBIS' AND percentage=0 AND name LIKE 'Exento%'`, cid);
  const tax = (name, type, percentage, creditable, description) => {
    if (!get('SELECT 1 FROM taxes WHERE company_id=? AND type=? AND percentage=?', cid, type, percentage))
      insert('taxes', { company_id: cid, name, type, percentage, creditable, description });
  };
  tax('ITBIS 0%', 'ITBIS', 0, 1, 'Bienes y servicios gravados a tasa cero');
  tax('Exento', 'Exento', 0, 1, 'Bienes y servicios exentos');
  tax('Propina legal', 'Propina legal', 10, 0, '10% de ley para restaurantes y bares');
  tax('CDT', 'CDT', 2, 0, 'Contribución al Desarrollo de las Telecomunicaciones');
  if (!get('SELECT 1 FROM retentions WHERE company_id=?', cid))
    for (const [name, type, percentage, description] of RETENTIONS) insert('retentions', { company_id: cid, name, type, percentage, description });
  // Los productos existentes se creaban con «vender en negativo» activo por defecto; se desactiva una vez (se puede reactivar por producto).
  applyCatalogUpdate(cid, 'stock-sin-negativo', () => run('UPDATE items SET allow_negative=0 WHERE company_id=?', cid));
  applyCatalogUpdate(cid, 'ley-30-26-art-309-e-isc', () => {
    for (const [name, type, percentage, description] of LEY_30_26_ART_309_RETENTIONS) {
      if (!get('SELECT 1 FROM retentions WHERE company_id=? AND name=?', cid, name)) insert('retentions', { company_id: cid, name, type, percentage, description });
    }
    for (const [name, type, percentage, creditable, description] of LEY_30_26_TAXES) {
      if (!get('SELECT 1 FROM taxes WHERE company_id=? AND name=?', cid, name)) insert('taxes', { company_id: cid, name, type, percentage, creditable, description });
    }
  });
  applyCatalogUpdate(cid, 'ley-30-26-servicios-tecnicos-3', () => {
    for (const [name, type, percentage, description] of LEY_30_26_SERVICIOS_TECNICOS) {
      if (!get('SELECT 1 FROM retentions WHERE company_id=? AND name=?', cid, name)) insert('retentions', { company_id: cid, name, type, percentage, description });
    }
  });
  applyCatalogUpdate(cid, 'ley-30-26-retenciones', () => {
    for (const [name, type, percentage, description] of LEY_30_26_RETENTIONS) {
      if (!get('SELECT 1 FROM retentions WHERE company_id=? AND name=?', cid, name)) insert('retentions', { company_id: cid, name, type, percentage, description });
    }
  });
  if (!get(`SELECT 1 FROM contacts WHERE company_id=? AND system_key='informal'`, cid))
    insert('contacts', { company_id: cid, name: 'Proveedor informal (gastos menores)', is_client: 0, is_provider: 1, id_type: 'Cédula', system_key: 'informal' });
}

export const defaultWarehouse = (cid) => get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', cid)?.id;
