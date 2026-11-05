import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Patrón expandir y contraer: cada migración debe ser compatible con la versión anterior
// (agregar, no quitar). Las operaciones destructivas requieren otro despliegue y aprobación.
export const MIGRATIONS = [
  { id: 1, name: 'baseline-2026-10', up() {} },
  { id: 2, name: 'idempotency-keys', up(db) {
    db.exec(`CREATE TABLE idempotency_keys (
      id INTEGER PRIMARY KEY,
      company_id INTEGER NOT NULL,
      key TEXT NOT NULL,
      route TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','done')),
      response_status INTEGER,
      response_body TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, key)
    );
    CREATE INDEX idx_idempotency_keys_created_at ON idempotency_keys(created_at);`);
  } },
  { id: 3, name: 'company-audit-log', up(db) {
    db.exec(`CREATE TABLE audit_log (
      id INTEGER PRIMARY KEY,
      company_id INTEGER NOT NULL,
      at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      user_id INTEGER,
      ip TEXT,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id INTEGER,
      before_json TEXT,
      after_json TEXT,
      prev_hash TEXT NOT NULL,
      hash TEXT NOT NULL,
      UNIQUE(company_id, hash)
    );
    CREATE INDEX idx_audit_log_company_id ON audit_log(company_id, id);
    CREATE TABLE audit_log_purge(company_id INTEGER PRIMARY KEY);
    CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
      BEGIN SELECT RAISE(ABORT, 'audit_log es de solo inserción'); END;
    CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
      WHEN NOT EXISTS (SELECT 1 FROM audit_log_purge WHERE company_id=OLD.company_id)
      BEGIN SELECT RAISE(ABORT, 'audit_log solo se elimina durante una purga autorizada'); END;`);
  } },
  { id: 4, name: 'app-state', up(db) {
    db.exec(`CREATE TABLE app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );`);
  } },
  { id: 5, name: 'notification-dismissals', up(db) {
    db.exec(`CREATE TABLE user_notification_dismissals (
      user_id INTEGER NOT NULL, notification_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
      dismissed_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY(user_id, notification_id)
    );`);
  } },
  { id: 6, name: 'company-ui-skin', up(db) { db.exec("ALTER TABLE companies ADD COLUMN ui_skin TEXT NOT NULL DEFAULT 'default'"); } },
  { id: 7, name: 'customer-credit-price-tiers-payment-reports', up(db) {
    const columns = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
    const hasTable = (table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
    if (hasTable('contacts')) {
      const contacts = columns('contacts');
      if (!contacts.has('grace_days')) db.exec('ALTER TABLE contacts ADD COLUMN grace_days INTEGER NOT NULL DEFAULT 0');
      if (!contacts.has('block_on_overdue')) db.exec('ALTER TABLE contacts ADD COLUMN block_on_overdue INTEGER NOT NULL DEFAULT 0');
    }
    db.exec(`CREATE TABLE IF NOT EXISTS item_price_tiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      min_quantity REAL NOT NULL CHECK(min_quantity > 0),
      max_quantity REAL CHECK(max_quantity IS NULL OR max_quantity >= min_quantity),
      price REAL NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(item_id, min_quantity)
    );
    CREATE INDEX IF NOT EXISTS idx_item_price_tiers_item ON item_price_tiers(item_id);
    CREATE TABLE IF NOT EXISTS customer_payment_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      doc_id INTEGER NOT NULL REFERENCES sales_docs(id) ON DELETE CASCADE,
      contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      amount REAL NOT NULL, bank_name TEXT, reference TEXT NOT NULL, date TEXT NOT NULL, notes TEXT,
      receipt_img TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_customer_payment_reports ON customer_payment_reports(company_id, doc_id);
    CREATE INDEX IF NOT EXISTS idx_customer_payment_reports_status ON customer_payment_reports(company_id, status);`);
  } },
  { id: 8, name: 'plan-advanced-unlimited', up(db, log = console) {
    const hasPlans = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='plans'").get();
    if (!hasPlans) {
      log.info('Migración 8 (plan-advanced-unlimited): planes no disponibles; 0 filas cambiadas.');
      return;
    }
    const users = db.prepare("UPDATE plans SET max_users=NULL WHERE code='advanced' AND max_users=40").run();
    const invoices = db.prepare("UPDATE plans SET max_invoices=NULL WHERE code='advanced' AND max_invoices IS NOT NULL").run();
    const plansChanged = users.changes || invoices.changes ? 1 : 0;
    log.info(`Migración 8 (plan-advanced-unlimited): ${plansChanged} plan(es) cambiado(s) (filas max_users=${users.changes}, max_invoices=${invoices.changes}).`);
  } },
  { id: 9, name: 'modulos-comisiones-lealtad-servicio-transferencias', up(db) {
    const hasTable = (table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
    const add = (table, column, definition) => {
      if (hasTable(table) && !db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column))
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    };
    add('customer_payment_reports', 'rejection_reason', 'TEXT');
    add('customer_payment_reports', 'resolved_at', 'TEXT');
    add('customer_payment_reports', 'resolved_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
    // payment_id de la implementación WIP se conserva si existe, pero no se usa ni se agrega.
    add('users', 'commission_pct', 'REAL NOT NULL DEFAULT 0 CHECK(commission_pct BETWEEN 0 AND 100)');
    add('users', 'commission_basis', "TEXT NOT NULL DEFAULT 'collected' CHECK(commission_basis IN ('collected','invoiced'))");
    add('contacts', 'loyalty_points', 'REAL NOT NULL DEFAULT 0 CHECK(loyalty_points BETWEEN 0 AND 1000000000)');
    for (const column of ['fixed_discount', 'fixed_price', 'min_order_amount'])
      add('pos_promotions', column, `REAL NOT NULL DEFAULT 0 CHECK(${column} BETWEEN 0 AND 1000000000)`);
    add('pos_promotions', 'description', 'TEXT');
    db.exec(`
CREATE TABLE IF NOT EXISTS warehouse_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  date TEXT NOT NULL,
  from_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  to_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  status TEXT NOT NULL DEFAULT 'in_transit' CHECK(status IN ('in_transit','received','void')),
  notes TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  received_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  received_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_transfers_company ON warehouse_transfers(company_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_status ON warehouse_transfers(company_id, status);

CREATE TABLE IF NOT EXISTS warehouse_transfer_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transfer_id INTEGER NOT NULL REFERENCES warehouse_transfers(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  quantity REAL NOT NULL CHECK(quantity > 0 AND quantity <= 1000000),
  unit_cost REAL NOT NULL DEFAULT 0 CHECK(unit_cost BETWEEN 0 AND 1000000000)
);
CREATE INDEX IF NOT EXISTS idx_transfer_lines ON warehouse_transfer_lines(transfer_id);

CREATE TABLE IF NOT EXISTS loyalty_settings (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  points_per_amount REAL NOT NULL DEFAULT 100 CHECK(points_per_amount BETWEEN 0.01 AND 1000000000),
  point_value REAL NOT NULL DEFAULT 1.0 CHECK(point_value BETWEEN 0.01 AND 1000000),
  min_redeem_points REAL NOT NULL DEFAULT 10 CHECK(min_redeem_points BETWEEN 0 AND 1000000000),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS loyalty_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK(type IN ('earned','redeemed','adjusted')),
  points REAL NOT NULL CHECK(points BETWEEN -1000000000 AND 1000000000 AND (type='adjusted' OR (type='earned' AND points>=0) OR (type='redeemed' AND points<=0))),
  amount_equivalent REAL NOT NULL DEFAULT 0 CHECK(amount_equivalent BETWEEN 0 AND 1000000000),
  doc_id INTEGER REFERENCES sales_docs(id) ON DELETE SET NULL,
  payment_id INTEGER REFERENCES payments(id) ON DELETE SET NULL,
  notes TEXT,
  date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_loyalty_contact ON loyalty_transactions(company_id, contact_id, date DESC);

CREATE TABLE IF NOT EXISTS service_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','diagnosing','budgeted','repairing','ready','delivered','canceled')),
  equipment_type TEXT NOT NULL,
  brand TEXT,
  model TEXT,
  serial_number TEXT,
  color TEXT,
  accessories TEXT,
  fault_reported TEXT NOT NULL,
  diagnosis TEXT,
  solution TEXT,
  technician_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT,
  public_token TEXT UNIQUE,
  total_parts REAL NOT NULL DEFAULT 0 CHECK(total_parts BETWEEN 0 AND 1000000000),
  total_labor REAL NOT NULL DEFAULT 0 CHECK(total_labor BETWEEN 0 AND 1000000000),
  total REAL NOT NULL DEFAULT 0 CHECK(total BETWEEN 0 AND 1000000000),
  invoice_id INTEGER REFERENCES sales_docs(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  delivered_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_service_orders_company ON service_orders(company_id, status, date DESC);
CREATE INDEX IF NOT EXISTS idx_service_orders_contact ON service_orders(company_id, contact_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_token ON service_orders(public_token) WHERE public_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS service_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK(type IN ('part','labor')),
  item_id INTEGER REFERENCES items(id),
  description TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1 CHECK(quantity > 0 AND quantity <= 1000000),
  unit_price REAL NOT NULL DEFAULT 0 CHECK(unit_price BETWEEN 0 AND 1000000000),
  total REAL NOT NULL DEFAULT 0 CHECK(total BETWEEN 0 AND 1000000000)
);
CREATE INDEX IF NOT EXISTS idx_service_order_items ON service_order_items(order_id);
`);
    add('service_orders', 'public_token_expires_at', 'TEXT');
    // Los tokens WIP sin caducidad quedan revocados; solo se publican tokens con vencimiento.
    // CHECK equivalentes para columnas/tablas WIP ya existentes, sin reconstruir ni borrar datos.
    const guards = {
      users: "commission_pct BETWEEN 0 AND 100 AND commission_basis IN ('collected','invoiced')",
      contacts: 'loyalty_points BETWEEN 0 AND 1000000000',
      pos_promotions: "kind IN ('percent','fixed_discount','fixed_price','bogo') AND percent BETWEEN 0 AND 100 AND fixed_discount BETWEEN 0 AND 1000000000 AND fixed_price BETWEEN 0 AND 1000000000 AND min_order_amount BETWEEN 0 AND 1000000000 AND buy_qty BETWEEN 0 AND 1000000 AND pay_qty BETWEEN 0 AND 1000000",
      warehouse_transfers: "status IN ('in_transit','received','void') AND from_warehouse_id<>to_warehouse_id",
      warehouse_transfer_lines: 'quantity > 0 AND quantity <= 1000000 AND unit_cost BETWEEN 0 AND 1000000000',
      loyalty_settings: 'enabled IN (0,1) AND points_per_amount BETWEEN 0.01 AND 1000000000 AND point_value BETWEEN 0.01 AND 1000000 AND min_redeem_points BETWEEN 0 AND 1000000000',
      loyalty_transactions: "type IN ('earned','redeemed','adjusted') AND points BETWEEN -1000000000 AND 1000000000 AND amount_equivalent BETWEEN 0 AND 1000000000 AND (type='adjusted' OR (type='earned' AND points>=0) OR (type='redeemed' AND points<=0))",
      service_orders: "status IN ('received','diagnosing','budgeted','repairing','ready','delivered','canceled') AND total_parts BETWEEN 0 AND 1000000000 AND total_labor BETWEEN 0 AND 1000000000 AND total BETWEEN 0 AND 1000000000",
      service_order_items: "type IN ('part','labor') AND quantity > 0 AND quantity <= 1000000 AND unit_price BETWEEN 0 AND 1000000000 AND total BETWEEN 0 AND 1000000000",
    };
    for (const [table, condition] of Object.entries(guards)) {
      if (!hasTable(table)) continue;
      if (db.prepare(`SELECT 1 FROM ${table} WHERE NOT (${condition}) OR (${condition}) IS NULL LIMIT 1`).get())
        throw new Error(`Datos inválidos en ${table}; revisar la copia previa antes de migrar.`);
      const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      const next = condition.replace(/'(?:''|[^'])*'|\b[a-z_]+\b/g, (word) => cols.includes(word) ? `NEW.${word}` : word);
      for (const event of ['INSERT', 'UPDATE']) db.exec(`CREATE TRIGGER IF NOT EXISTS m9_${table}_${event.toLowerCase()}
        BEFORE ${event} ON ${table} WHEN NOT (${next}) OR (${next}) IS NULL
        BEGIN SELECT RAISE(ABORT, 'CHECK modulos: ${table}'); END;`);
    }
  } },
  { id: 10, name: 'payroll-and-hr', up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        first_name TEXT NOT NULL,
        last_name TEXT NOT NULL,
        identification_type TEXT NOT NULL DEFAULT 'Cédula' CHECK(identification_type IN ('Cédula', 'Pasaporte')),
        identification TEXT NOT NULL,
        nss TEXT,
        email TEXT,
        phone TEXT,
        address TEXT,
        department TEXT DEFAULT 'General',
        job_title TEXT NOT NULL,
        hire_date TEXT NOT NULL,
        termination_date TEXT,
        salary_monthly REAL NOT NULL DEFAULT 0 CHECK(salary_monthly >= 0 AND salary_monthly <= 100000000),
        payment_frequency TEXT NOT NULL DEFAULT 'quincenal' CHECK(payment_frequency IN ('quincenal', 'mensual', 'semanal')),
        payment_method TEXT NOT NULL DEFAULT 'transferencia' CHECK(payment_method IN ('transferencia', 'efectivo', 'cheque')),
        bank_name TEXT,
        bank_account_type TEXT CHECK(bank_account_type IN ('corriente', 'ahorros', NULL)),
        bank_account_number TEXT,
        status TEXT NOT NULL DEFAULT 'activo' CHECK(status IN ('activo', 'inactivo', 'licencia', 'liquidado')),
        tss_exempt INTEGER NOT NULL DEFAULT 0 CHECK(tss_exempt IN (0, 1)),
        isr_exempt INTEGER NOT NULL DEFAULT 0 CHECK(isr_exempt IN (0, 1)),
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(company_id, identification)
      );
      CREATE INDEX IF NOT EXISTS idx_employees_company_status ON employees(company_id, status);
      CREATE INDEX IF NOT EXISTS idx_employees_company_dept ON employees(company_id, department);

      CREATE TABLE IF NOT EXISTS payroll_periods (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        name TEXT NOT NULL,
        frequency TEXT NOT NULL DEFAULT 'quincenal' CHECK(frequency IN ('quincenal', 'mensual', 'semanal', 'extraordinaria')),
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        payment_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'approved', 'paid', 'void')),
        total_gross REAL NOT NULL DEFAULT 0,
        total_tss_employee REAL NOT NULL DEFAULT 0,
        total_isr_employee REAL NOT NULL DEFAULT 0,
        total_other_deductions REAL NOT NULL DEFAULT 0,
        total_net REAL NOT NULL DEFAULT 0,
        total_tss_employer REAL NOT NULL DEFAULT 0,
        total_infotep_employer REAL NOT NULL DEFAULT 0,
        journal_entry_id INTEGER REFERENCES journal_entries(id) ON DELETE SET NULL,
        created_by INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        approved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_payroll_periods_company ON payroll_periods(company_id, start_date);

      CREATE TABLE IF NOT EXISTS payroll_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        period_id INTEGER NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
        employee_id INTEGER NOT NULL REFERENCES employees(id),
        company_id INTEGER NOT NULL REFERENCES companies(id),
        base_salary REAL NOT NULL DEFAULT 0,
        days_worked REAL NOT NULL DEFAULT 15,
        ordinary_salary REAL NOT NULL DEFAULT 0,
        overtime_hours_35 REAL NOT NULL DEFAULT 0,
        overtime_amount_35 REAL NOT NULL DEFAULT 0,
        overtime_hours_100 REAL NOT NULL DEFAULT 0,
        overtime_amount_100 REAL NOT NULL DEFAULT 0,
        commissions REAL NOT NULL DEFAULT 0,
        bonuses REAL NOT NULL DEFAULT 0,
        other_earnings REAL NOT NULL DEFAULT 0,
        gross_salary REAL NOT NULL DEFAULT 0,
        sfs_employee REAL NOT NULL DEFAULT 0,
        afp_employee REAL NOT NULL DEFAULT 0,
        total_tss_employee REAL NOT NULL DEFAULT 0,
        isr_employee REAL NOT NULL DEFAULT 0,
        advance_deductions REAL NOT NULL DEFAULT 0,
        loan_deductions REAL NOT NULL DEFAULT 0,
        other_deductions REAL NOT NULL DEFAULT 0,
        total_deductions REAL NOT NULL DEFAULT 0,
        net_salary REAL NOT NULL DEFAULT 0,
        sfs_employer REAL NOT NULL DEFAULT 0,
        afp_employer REAL NOT NULL DEFAULT 0,
        srl_employer REAL NOT NULL DEFAULT 0,
        infotep_employer REAL NOT NULL DEFAULT 0,
        total_employer_cost REAL NOT NULL DEFAULT 0,
        notes TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_payroll_items_period ON payroll_items(period_id);
      CREATE INDEX IF NOT EXISTS idx_payroll_items_employee ON payroll_items(employee_id);

      CREATE TABLE IF NOT EXISTS payroll_novelties (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        employee_id INTEGER NOT NULL REFERENCES employees(id),
        period_id INTEGER REFERENCES payroll_periods(id),
        type TEXT NOT NULL CHECK(type IN ('overtime_35', 'overtime_100', 'commission', 'bonus', 'other_earning', 'advance', 'deduction', 'absence')),
        description TEXT NOT NULL,
        hours REAL DEFAULT 0,
        amount REAL NOT NULL DEFAULT 0,
        applied INTEGER NOT NULL DEFAULT 0 CHECK(applied IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_payroll_novelties_emp ON payroll_novelties(company_id, employee_id, applied);

      CREATE TABLE IF NOT EXISTS labor_settlements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        employee_id INTEGER NOT NULL REFERENCES employees(id),
        hire_date TEXT NOT NULL,
        termination_date TEXT NOT NULL,
        monthly_salary REAL NOT NULL,
        daily_salary REAL NOT NULL,
        reason TEXT NOT NULL CHECK(reason IN ('despido_injustificado', 'desahucio_empleador', 'desahucio_trabajador', 'dimision_justificada', 'mutuo_acuerdo')),
        includes_preaviso INTEGER NOT NULL DEFAULT 1 CHECK(includes_preaviso IN (0, 1)),
        days_preaviso REAL NOT NULL DEFAULT 0,
        amount_preaviso REAL NOT NULL DEFAULT 0,
        includes_cesantia INTEGER NOT NULL DEFAULT 1 CHECK(includes_cesantia IN (0, 1)),
        days_cesantia REAL NOT NULL DEFAULT 0,
        amount_cesantia REAL NOT NULL DEFAULT 0,
        vacation_days_pending REAL NOT NULL DEFAULT 0,
        amount_vacations REAL NOT NULL DEFAULT 0,
        amount_christmas_salary REAL NOT NULL DEFAULT 0,
        total_settlement REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'calculated' CHECK(status IN ('calculated', 'paid', 'void')),
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_labor_settlements_company ON labor_settlements(company_id, employee_id);
    `);
  } },
  { id: 11, name: 'hr-advanced-and-tax-reports', up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS employee_vacations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        employee_id INTEGER NOT NULL REFERENCES employees(id),
        year INTEGER NOT NULL,
        days_entitled INTEGER NOT NULL DEFAULT 14,
        days_taken INTEGER NOT NULL DEFAULT 0,
        start_date TEXT,
        end_date TEXT,
        return_date TEXT,
        status TEXT NOT NULL DEFAULT 'aprobada' CHECK(status IN ('solicitada', 'aprobada', 'tomada', 'cancelada')),
        payment_status TEXT NOT NULL DEFAULT 'pendiente' CHECK(payment_status IN ('pendiente', 'pagada')),
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_employee_vacations_emp ON employee_vacations(company_id, employee_id, year);

      CREATE TABLE IF NOT EXISTS employee_leaves (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        employee_id INTEGER NOT NULL REFERENCES employees(id),
        type TEXT NOT NULL CHECK(type IN ('medica', 'maternidad', 'paternidad', 'duelo', 'matrimonio', 'estudio', 'sin_sueldo', 'otra')),
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        days INTEGER NOT NULL DEFAULT 1,
        paid INTEGER NOT NULL DEFAULT 1 CHECK(paid IN (0, 1)),
        subsidized_by_tss INTEGER NOT NULL DEFAULT 0 CHECK(subsidized_by_tss IN (0, 1)),
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_employee_leaves_emp ON employee_leaves(company_id, employee_id);

      CREATE TABLE IF NOT EXISTS employee_documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        employee_id INTEGER NOT NULL REFERENCES employees(id),
        title TEXT NOT NULL,
        document_type TEXT NOT NULL CHECK(document_type IN ('cedula', 'contrato', 'curriculum', 'titulo', 'amonestacion', 'evaluacion', 'acuerdo_confidencialidad', 'otro')),
        file_url TEXT,
        file_name TEXT,
        file_size INTEGER,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_employee_documents_emp ON employee_documents(company_id, employee_id);

      CREATE TABLE IF NOT EXISTS employee_letters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        employee_id INTEGER NOT NULL REFERENCES employees(id),
        letter_type TEXT NOT NULL CHECK(letter_type IN ('trabajo_general', 'consulado_visa', 'banco_credito', 'otra')),
        addressed_to TEXT NOT NULL,
        show_salary INTEGER NOT NULL DEFAULT 1 CHECK(show_salary IN (0, 1)),
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_employee_letters_emp ON employee_letters(company_id, employee_id);
    `);
  } },
  { id: 12, name: 'opening-balance-batches', up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS opening_balance_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      kind TEXT NOT NULL CHECK(kind IN ('receivable','payable')),
      cut_off_date TEXT NOT NULL,
      control_account_id INTEGER NOT NULL REFERENCES accounts(id),
      counter_account_id INTEGER NOT NULL REFERENCES accounts(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','confirmed','reversed')),
      draft_lines_json TEXT NOT NULL DEFAULT '[]',
      total REAL NOT NULL DEFAULT 0, documents INTEGER NOT NULL DEFAULT 0, contacts INTEGER NOT NULL DEFAULT 0,
      content_hash TEXT, notes TEXT,
      created_by INTEGER REFERENCES users(id), confirmed_by INTEGER REFERENCES users(id), confirmed_at TEXT,
      reversed_by INTEGER REFERENCES users(id), reversed_at TEXT, reverse_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_opening_batches_company ON opening_balance_batches(company_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_opening_confirmed_hash ON opening_balance_batches(company_id, content_hash) WHERE status='confirmed';`);
    for (const table of ['sales_docs', 'purchase_docs']) {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) continue;
      for (const column of ['opening_batch_id INTEGER REFERENCES opening_balance_batches(id)',
        'source_doc_type TEXT', 'source_reference TEXT', 'source_date TEXT', 'original_amount REAL',
        'source_currency TEXT', 'source_exchange_rate REAL', 'source_amount REAL'])
        if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_opening ON ${table}(company_id, opening_batch_id)`);
    }
  } },
  { id: 13, name: 'company-modules', up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS company_modules (
      company_id INTEGER NOT NULL REFERENCES companies(id),
      module_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
      updated_by TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')), notes TEXT,
      PRIMARY KEY (company_id, module_key)
    );`);
  } },
  { id: 14, name: 'projects', up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      code TEXT NOT NULL, name TEXT NOT NULL, description TEXT,
      contact_id INTEGER REFERENCES contacts(id), manager_user_id INTEGER REFERENCES users(id),
      start_date TEXT, end_date TEXT, end_date_actual TEXT,
      status TEXT NOT NULL DEFAULT 'planning' CHECK(status IN ('planning','active','on_hold','completed','canceled')),
      cost_center_id INTEGER NOT NULL REFERENCES cost_centers(id),
      current_version_id INTEGER, archived_at TEXT, created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(company_id, code), UNIQUE(cost_center_id));
    CREATE INDEX IF NOT EXISTS idx_projects_company ON projects(company_id, status);
    CREATE TABLE IF NOT EXISTS project_budget_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      project_id INTEGER NOT NULL REFERENCES projects(id), version_no INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','superseded')),
      label TEXT, reason TEXT, total_cost REAL NOT NULL DEFAULT 0, total_price REAL NOT NULL DEFAULT 0,
      approved_by INTEGER REFERENCES users(id), approved_at TEXT, created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(project_id, version_no));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_one_draft ON project_budget_versions(project_id) WHERE status='draft';
    CREATE INDEX IF NOT EXISTS idx_budget_versions_company ON project_budget_versions(company_id, project_id);
    CREATE TABLE IF NOT EXISTS project_budget_chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      version_id INTEGER NOT NULL REFERENCES project_budget_versions(id), code TEXT NOT NULL, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_budget_chapters ON project_budget_chapters(company_id, version_id);
    CREATE TABLE IF NOT EXISTS project_budget_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      version_id INTEGER NOT NULL REFERENCES project_budget_versions(id), chapter_id INTEGER NOT NULL REFERENCES project_budget_chapters(id),
      line_key TEXT NOT NULL, code TEXT NOT NULL, description TEXT NOT NULL, unit TEXT NOT NULL,
      quantity REAL NOT NULL CHECK(quantity > 0), unit_cost REAL NOT NULL CHECK(unit_cost >= 0), unit_price REAL NOT NULL CHECK(unit_price >= 0),
      total_cost REAL NOT NULL, total_price REAL NOT NULL, sort INTEGER NOT NULL DEFAULT 0, UNIQUE(version_id, line_key));
    CREATE INDEX IF NOT EXISTS idx_budget_lines ON project_budget_lines(company_id, version_id);
    CREATE TABLE IF NOT EXISTS project_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      project_id INTEGER NOT NULL REFERENCES projects(id), line_key TEXT NOT NULL, date TEXT NOT NULL,
      physical_pct REAL NOT NULL CHECK(physical_pct >= 0 AND physical_pct <= 100), note TEXT,
      created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_project_progress ON project_progress(company_id, project_id, line_key, date);`);
  } },
  { id: 15, name: 'apu', up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS apu_analyses (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      code TEXT NOT NULL, name TEXT NOT NULL, category TEXT, unit TEXT NOT NULL,
      current_version_id INTEGER, archived_at TEXT, created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(company_id, code));
    CREATE INDEX IF NOT EXISTS idx_apu_analyses_company ON apu_analyses(company_id, archived_at);
    CREATE TABLE IF NOT EXISTS apu_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      analysis_id INTEGER NOT NULL REFERENCES apu_analyses(id), version_no INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','superseded')),
      indirect_pct REAL NOT NULL DEFAULT 0, admin_pct REAL NOT NULL DEFAULT 0, profit_pct REAL NOT NULL DEFAULT 0,
      tools_pct_of_labor REAL NOT NULL DEFAULT 0, profit_base TEXT NOT NULL DEFAULT 'subtotal' CHECK(profit_base IN ('subtotal','direct')),
      tools_cost REAL NOT NULL DEFAULT 0, direct_cost REAL NOT NULL DEFAULT 0, indirect_cost REAL NOT NULL DEFAULT 0,
      admin_cost REAL NOT NULL DEFAULT 0, profit REAL NOT NULL DEFAULT 0, unit_price REAL NOT NULL DEFAULT 0,
      reason TEXT, approved_by INTEGER REFERENCES users(id), approved_at TEXT, created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(analysis_id, version_no));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_apu_one_draft ON apu_versions(analysis_id) WHERE status='draft';
    CREATE INDEX IF NOT EXISTS idx_apu_versions_company ON apu_versions(company_id, analysis_id);
    CREATE TABLE IF NOT EXISTS apu_crews (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      name TEXT NOT NULL, members_json TEXT NOT NULL DEFAULT '[]', daily_cost REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_apu_crews_company ON apu_crews(company_id, active);
    CREATE TABLE IF NOT EXISTS apu_resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
      version_id INTEGER NOT NULL REFERENCES apu_versions(id),
      type TEXT NOT NULL CHECK(type IN ('material','labor','crew','equipment','tool','transport','subcontract')),
      item_id INTEGER REFERENCES items(id), crew_id INTEGER REFERENCES apu_crews(id),
      description TEXT NOT NULL, unit TEXT NOT NULL,
      quantity REAL, yield_per_day REAL CHECK(yield_per_day IS NULL OR yield_per_day > 0), daily_cost REAL, unit_cost REAL,
      waste_pct REAL NOT NULL DEFAULT 0 CHECK(waste_pct >= 0 AND waste_pct < 100), line_cost REAL NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_apu_resources ON apu_resources(company_id, version_id);`);
  } },
  { id: 16, name: 'project-apu-lines', up(db) {
    const has = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_budget_lines'").get() && !has('project_budget_lines', 'apu_version_id'))
      db.exec('ALTER TABLE project_budget_lines ADD COLUMN apu_version_id INTEGER REFERENCES apu_versions(id)');
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='purchase_doc_lines'").get() && !has('purchase_doc_lines', 'project_line_key')) {
      db.exec('ALTER TABLE purchase_doc_lines ADD COLUMN project_line_key TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS idx_purchase_lines_project_key ON purchase_doc_lines(project_line_key) WHERE project_line_key IS NOT NULL');
    }
  } },
  { id: 17, name: 'hospitality', up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS hosp_settings (
      company_id INTEGER PRIMARY KEY REFERENCES companies(id), legal_tip INTEGER NOT NULL DEFAULT 0 CHECK(legal_tip IN (0,1)), updated_at TEXT);
    CREATE TABLE IF NOT EXISTS hosp_areas (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), name TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
    CREATE INDEX IF NOT EXISTS idx_hosp_areas ON hosp_areas(company_id, active);
    CREATE TABLE IF NOT EXISTS hosp_tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), area_id INTEGER NOT NULL REFERENCES hosp_areas(id),
      name TEXT NOT NULL, seats INTEGER NOT NULL DEFAULT 4, active INTEGER NOT NULL DEFAULT 1);
    CREATE INDEX IF NOT EXISTS idx_hosp_tables ON hosp_tables(company_id, area_id);
    CREATE TABLE IF NOT EXISTS hosp_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), shift_id INTEGER NOT NULL REFERENCES pos_shifts(id),
      kind TEXT NOT NULL CHECK(kind IN ('restaurant','bar')), table_id INTEGER REFERENCES hosp_tables(id), tab_name TEXT,
      contact_id INTEGER REFERENCES contacts(id), waiter_user_id INTEGER REFERENCES users(id), guests INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','void')), version INTEGER NOT NULL DEFAULT 0,
      opened_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT, void_reason TEXT);
    CREATE INDEX IF NOT EXISTS idx_hosp_orders ON hosp_orders(company_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_hosp_one_open_per_table ON hosp_orders(company_id, table_id) WHERE status='open' AND table_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS hosp_order_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), order_id INTEGER NOT NULL REFERENCES hosp_orders(id),
      item_id INTEGER NOT NULL REFERENCES items(id), description TEXT NOT NULL, quantity REAL NOT NULL CHECK(quantity > 0), note TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','void')), ticket_id INTEGER, bill_id INTEGER,
      void_reason TEXT, created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_hosp_lines ON hosp_order_lines(company_id, order_id);
    CREATE TABLE IF NOT EXISTS hosp_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), order_id INTEGER NOT NULL REFERENCES hosp_orders(id),
      kind TEXT NOT NULL CHECK(kind IN ('new','void')), lines_json TEXT NOT NULL, created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_hosp_tickets ON hosp_tickets(company_id, order_id);
    CREATE TABLE IF NOT EXISTS hosp_bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id), order_id INTEGER NOT NULL REFERENCES hosp_orders(id),
      sales_doc_id INTEGER NOT NULL REFERENCES sales_docs(id), legal_tip_waived INTEGER NOT NULL DEFAULT 0, waiver_reason TEXT,
      created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_hosp_bills ON hosp_bills(company_id, order_id);`);
  } },
  { id: 18, name: 'purchase-units', up(db) {
    // Las migraciones corren también sobre bases vacías o parciales (pruebas, bases nuevas): solo se altera lo que existe.
    const exists = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
    const has = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
    const add = (t, c, def) => { if (exists(t) && !has(t, c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
    add('items', 'purchase_unit', 'TEXT');
    add('items', 'purchase_factor', 'REAL');
    add('purchase_doc_lines', 'unit_factor', 'REAL');
  } },
];
export const LATEST_SCHEMA_VERSION = MIGRATIONS.at(-1)?.id ?? 0;

function timestampFor(date) {
  const part = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}${part(date.getSeconds())}`;
}

function integrityOk(filePath) {
  const copy = new DatabaseSync(filePath, { readOnly: true });
  try { return copy.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok'; }
  finally { copy.close(); }
}

function cleanupBackups(backupDir) {
  const files = fs.readdirSync(backupDir)
    .filter((name) => /^premigracion-.*\.db$/.test(name))
    .map((name) => ({ name, mtime: fs.statSync(path.join(backupDir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  for (const { name } of files.slice(5)) fs.rmSync(path.join(backupDir, name), { force: true });
}

function ensureSpace({ db, backupDir, statfs }) {
  const disk = statfs(backupDir);
  const unit = Number(disk.bsize ?? disk.frsize);
  const free = Number(disk.bavail ?? disk.bfree) * unit;
  const total = Number(disk.blocks) * unit;
  const source = db.prepare('PRAGMA database_list').all().find((row) => row.name === 'main')?.file;
  const size = source ? fs.statSync(source).size : 0;
  const threshold = Number(process.env.ALERT_DISK_FREE_PERCENT || 0.1);
  if (free < 1.5 * size || total <= 0 || free / total < threshold)
    throw new Error('Espacio insuficiente para el respaldo previo de migración.');
}

export function runMigrations({ db, backupDir, migrations = MIGRATIONS, statfs = fs.statfsSync, now = new Date(), log = console }) {
  if (!db) throw new TypeError('runMigrations requiere db.');
  const ordered = [...migrations].sort((a, b) => a.id - b.id);
  for (let index = 0; index < ordered.length; index += 1) {
    if (ordered[index].id !== index + 1) throw new Error('Los ids de migración deben ser consecutivos desde 1.');
  }
  const latest = ordered.at(-1)?.id ?? 0;
  const current = Number(db.prepare('PRAGMA user_version').get().user_version);
  if (current > latest) {
    const message = `La base usa schema_version ${current}, más nuevo que el código (${latest}).`;
    log.warn(message);
    if (process.env.STRICT_SCHEMA_VERSION === '1') throw new Error(message);
    return { version: current, backupPath: null };
  }
  if (current === latest) return { version: current, backupPath: null };

  let backupPath = null;
  const company = db.prepare('SELECT COUNT(*) AS count FROM companies').get();
  if (Number(company?.count) > 0) {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    ensureSpace({ db, backupDir, statfs });
    const file = `premigracion-v${current}-a-v${latest}-${timestampFor(new Date(now))}.db`;
    backupPath = path.join(backupDir, file);
    try {
      const escaped = backupPath.replaceAll("'", "''");
      db.exec(`VACUUM INTO '${escaped}'`);
      fs.chmodSync(backupPath, 0o600);
      if (!integrityOk(backupPath)) throw new Error('PRAGMA integrity_check no devolvió ok.');
      try {
        cleanupBackups(backupDir);
      } catch (error) {
        log.warn(`No se pudieron limpiar respaldos previos de migración: ${error.message}`);
      }
    } catch (error) {
      try { fs.rmSync(backupPath, { force: true }); } catch { /* conserva el error original */ }
      throw new Error(`No se pudo crear/verificar el respaldo previo de migración ${backupPath}: ${error.message}`, { cause: error });
    }
  }

  for (const migration of ordered.filter((item) => item.id > current)) {
    try {
      db.exec('BEGIN IMMEDIATE');
      migration.up(db, log);
      db.exec(`PRAGMA user_version = ${migration.id}`);
      db.exec('COMMIT');
      log.info(`Migración ${migration.id} (${migration.name}) aplicada.`);
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* la transacción pudo quedar cerrada */ }
      throw new Error(`Falló la migración ${migration.id} (${migration.name}): ${error.message}. Respaldo previo: ${backupPath || 'no requerido (base vacía)'}`, { cause: error });
    }
  }
  return { version: latest, backupPath };
}
