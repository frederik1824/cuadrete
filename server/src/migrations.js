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
