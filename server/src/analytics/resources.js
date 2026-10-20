import { all, get, run, tx } from '../db.js';
import { businessDay } from './constants.js';
import { getInternalCompanyIds } from './internal-companies.js';

// Monitoreo de recursos por empresa. Solo MIDE y reporta: no borra, no limita ni restringe cuentas.
// Filas, documentos y adjuntos son conteos reales; los bytes de base de datos por empresa son una ESTIMACIÓN
// (el tamaño real del archivo repartido en proporción a las filas de cada empresa).
const EXCLUDED_TABLES = new Set([
  'activity_events', 'company_activity_daily', 'company_health', 'resource_usage_daily', 'retention_tasks',
  'retention_contacts', 'company_comm_prefs', 'sessions', 'platform_audit', 'user_notifications_read',
]);
const DOCUMENT_TABLES = ['sales_docs', 'purchase_docs'];
const DAY_MS = 24 * 60 * 60 * 1000;

let companyTablesCache = null;

function companyTables() {
  if (companyTablesCache) return companyTablesCache;
  const names = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .map((row) => row.name)
    .filter((name) => !EXCLUDED_TABLES.has(name));
  companyTablesCache = names.filter((name) => all(`PRAGMA table_info("${name}")`)
    .some((column) => column.name === 'company_id'));
  return companyTablesCache;
}

function addCounts(target, rows, field = 'n') {
  for (const row of rows) target.set(row.company_id, (target.get(row.company_id) || 0) + Number(row[field] || 0));
}

function countByCompany(tables) {
  const counts = new Map();
  for (const table of tables) {
    addCounts(counts, all(`SELECT company_id, COUNT(*) n FROM "${table}"
      WHERE company_id IS NOT NULL GROUP BY company_id`));
  }
  return counts;
}

function attachmentBytesByCompany() {
  const bytes = new Map();
  addCounts(bytes, all('SELECT company_id, COALESCE(SUM(LENGTH(data)),0) n FROM item_images GROUP BY company_id'));
  addCounts(bytes, all(`SELECT id AS company_id, COALESCE(LENGTH(logo),0) + COALESCE(LENGTH(logo_pdf),0) n
    FROM companies`));
  return bytes;
}

function operationsByCompany(day) {
  const since = new Date(Date.parse(`${day}T00:00:00Z`) - 29 * DAY_MS).toISOString().slice(0, 10);
  const ops = new Map();
  addCounts(ops, all(`SELECT company_id, SUM(ops_count) n FROM company_activity_daily
    WHERE day BETWEEN ? AND ? GROUP BY company_id`, since, day));
  return ops;
}

export function databaseFileBytes() {
  const pages = Number(get('PRAGMA page_count')?.page_count || 0);
  const free = Number(get('PRAGMA freelist_count')?.freelist_count || 0);
  const size = Number(get('PRAGMA page_size')?.page_size || 0);
  return { file_bytes: pages * size, free_bytes: free * size, used_bytes: Math.max(0, pages - free) * size };
}

export function collectResourceUsage({ day = businessDay() } = {}) {
  const startedAt = Date.now();
  const internal = new Set(getInternalCompanyIds());
  const companies = all('SELECT id FROM companies').map((row) => row.id).filter((id) => !internal.has(id));
  const rows = countByCompany(companyTables());
  const docs = countByCompany(DOCUMENT_TABLES);
  const attachments = attachmentBytesByCompany();
  const ops = operationsByCompany(day);
  const totalRows = companies.reduce((sum, id) => sum + (rows.get(id) || 0), 0);
  const totalAttachments = companies.reduce((sum, id) => sum + (attachments.get(id) || 0), 0);
  const dataBytes = Math.max(0, databaseFileBytes().used_bytes - totalAttachments);

  tx(() => {
    for (const id of companies) {
      const companyRows = rows.get(id) || 0;
      const attached = attachments.get(id) || 0;
      const estimated = Math.round((totalRows ? companyRows / totalRows : 0) * dataBytes) + attached;
      run(`INSERT INTO resource_usage_daily(company_id, day, rows_total, docs_total, attachments_bytes,
          db_bytes_estimated, ops_30d) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(company_id, day) DO UPDATE SET rows_total=excluded.rows_total, docs_total=excluded.docs_total,
          attachments_bytes=excluded.attachments_bytes, db_bytes_estimated=excluded.db_bytes_estimated,
          ops_30d=excluded.ops_30d`,
      id, day, companyRows, docs.get(id) || 0, attached, estimated, ops.get(id) || 0);
    }
    run(`INSERT INTO analytics_meta(company_id, key, value) VALUES(NULL, 'last_resource_day', ?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value`, day);
  });
  return { day, companies: companies.length, rows_total: totalRows, duration_ms: Date.now() - startedAt };
}

export function collectResourcesIfDue(day = businessDay()) {
  if (get("SELECT value FROM analytics_meta WHERE key='last_resource_day'")?.value === day) return null;
  return collectResourceUsage({ day });
}

function latestDay() {
  return get('SELECT MAX(day) day FROM resource_usage_daily')?.day || null;
}

export function getResourceSummary() {
  const day = latestDay();
  const database = databaseFileBytes();
  if (!day) return { day: null, database, totals: null, by_state: [], by_plan: [], growth: null };
  const totals = get(`SELECT COUNT(*) companies, COALESCE(SUM(rows_total),0) rows, COALESCE(SUM(docs_total),0) docs,
      COALESCE(SUM(attachments_bytes),0) attachments_bytes, COALESCE(SUM(db_bytes_estimated),0) estimated_bytes
    FROM resource_usage_daily WHERE day=?`, day);
  const byState = all(`SELECT COALESCE(h.activity_state,'new') state, COUNT(*) companies, SUM(u.rows_total) rows,
      SUM(u.db_bytes_estimated) bytes FROM resource_usage_daily u
    LEFT JOIN company_health h ON h.company_id=u.company_id WHERE u.day=? GROUP BY 1 ORDER BY bytes DESC`, day);
  const byPlan = all(`SELECT COALESCE(p.name,'Sin plan') plan, COUNT(*) companies, SUM(u.db_bytes_estimated) bytes
    FROM resource_usage_daily u LEFT JOIN subscriptions s ON s.company_id=u.company_id
    LEFT JOIN plans p ON p.id=s.plan_id WHERE u.day=? GROUP BY 1 ORDER BY bytes DESC`, day);
  const growth = growthSince(day, totals.estimated_bytes);
  return { day, database, totals, by_state: byState, by_plan: byPlan, growth };
}

function growthSince(day, currentBytes) {
  const past = new Date(Date.parse(`${day}T00:00:00Z`) - 30 * DAY_MS).toISOString().slice(0, 10);
  const row = get(`SELECT MAX(day) day, SUM(db_bytes_estimated) bytes FROM resource_usage_daily
    WHERE day=(SELECT MAX(day) FROM resource_usage_daily WHERE day<=?)`, past);
  if (!row?.day || !row.bytes) return null;
  const change = ((currentBytes - row.bytes) / row.bytes) * 100;
  return { since: row.day, bytes: row.bytes, change_pct: Math.round(change * 10) / 10 };
}

const SORT_COLUMNS = {
  bytes: 'u.db_bytes_estimated', rows: 'u.rows_total', ops: 'u.ops_30d', attachments: 'u.attachments_bytes',
};

export function getTopCompanies({ by = 'bytes', state = '', limit = 20 } = {}) {
  const day = latestDay();
  if (!day) return [];
  const column = SORT_COLUMNS[by] || SORT_COLUMNS.bytes;
  const filters = ['u.day=?'];
  const params = [day];
  if (state) { filters.push("COALESCE(h.activity_state,'new')=?"); params.push(state); }
  return all(`SELECT u.company_id, COALESCE(c.trade_name, c.name) name, COALESCE(p.name,'Sin plan') plan,
      COALESCE(h.activity_state,'new') state, u.rows_total, u.docs_total, u.attachments_bytes,
      u.db_bytes_estimated, u.ops_30d
    FROM resource_usage_daily u JOIN companies c ON c.id=u.company_id
    LEFT JOIN company_health h ON h.company_id=u.company_id
    LEFT JOIN subscriptions s ON s.company_id=u.company_id LEFT JOIN plans p ON p.id=s.plan_id
    WHERE ${filters.join(' AND ')} ORDER BY ${column} DESC, u.company_id LIMIT ?`,
  ...params, Math.min(Math.max(Number(limit) || 20, 1), 100));
}

export function getResourceSeries(days = 90) {
  const count = Math.min(Math.max(Number(days) || 90, 7), 365);
  const since = new Date(Date.now() - count * DAY_MS).toISOString().slice(0, 10);
  return all(`SELECT day, SUM(db_bytes_estimated) bytes, SUM(rows_total) rows, SUM(attachments_bytes) attachments_bytes
    FROM resource_usage_daily WHERE day>=? GROUP BY day ORDER BY day`, since);
}
