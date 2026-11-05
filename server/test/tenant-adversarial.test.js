import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import forge from 'node-forge';
import { writeFileSync, mkdirSync } from 'node:fs';

// Pruebas adversariales multiempresa (A contra B). Solo datos sintéticos, base temporal y app en proceso:
// no abre puertos ni toca ninguna base real. Complementan tenant-sweep/tenant-isolation con:
//   1. fugas en respuestas BINARIAS (PDF, CSV, XML, imágenes) y en cabeceras,
//   2. parámetros de empresa manipulados (query, cabecera, cuerpo),
//   3. mutaciones realistas con ids de A y cuerpos válidos (no basura que falla en validación),
//   4. ciclo de vida de sesiones y permisos (revocación inmediata),
//   5. trabajos en segundo plano,
//   6. superficie pública y superadministración.
// Las pruebas marcadas `todo` documentan brechas CONOCIDAS (ver SEGURIDAD_MULTITENANT_CUADRATE.md): hoy fallan a
// propósito, no rompen la suite y pasarán a verde cuando se corrijan.
const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-adversarial-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.BACKUP_DIR = path.join(tempDir, 'backups');
process.env.ALLOW_DEMO_REGISTER = '1';
delete process.env.PLATFORM_ADMIN_EMAILS;
const express = (await import('express')).default;
const mounts = [];
const originalUse = express.application.use;
express.application.use = function patchedUse(...args) {
  if (typeof args[0] === 'string') for (const fn of args.slice(1)) if (fn?.stack) mounts.push([args[0], fn]);
  return originalUse.apply(this, args);
};
const { app } = await import('../src/index.js');
const { all, get, run, insert } = await import('../src/db.js');
const { hashPassword, hashToken, newToken } = await import('../src/lib.js');
const { runDue } = await import('../src/routes/recurring.js');

let requestAddress = 0;
function request(method, url, token, body, { headers = {}, contentType, raw, remoteAddress = `127.1.${Math.floor(++requestAddress / 250)}.${requestAddress % 250 + 1}` } = {}) {
  return new Promise((resolve) => {
    const payload = raw !== undefined ? Buffer.from(raw) : body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method, url, socket: { remoteAddress }, httpVersion: '1.1',
      headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': contentType || 'application/json', 'content-length': String(payload.length) } : {}) },
    });
    const chunks = [];
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {},
      setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; }, getHeader(name) { return this.headers[String(name).toLowerCase()]; },
      removeHeader(name) { delete this.headers[String(name).toLowerCase()]; }, writeHead(status) { this.statusCode = status; },
      write(chunk) { if (chunk) chunks.push(Buffer.from(chunk)); return true; },
      end(chunk) {
        if (chunk) chunks.push(Buffer.from(chunk));
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null; try { data = JSON.parse(text); } catch { /* no es JSON */ }
        resolve({ status: this.statusCode, headers: this.headers, body: text, data, bytes: Buffer.concat(chunks).length });
      },
    });
    try { app.handle(req, res, (error) => resolve({ status: error?.status || 500, headers: {}, body: String(error), data: null, bytes: 0 })); } catch (error) { resolve({ status: 500, headers: {}, body: String(error), data: null, bytes: 0 }); }
  });
}
const register = async (suffix, demo, extra = {}) => (await request('POST', '/api/auth/register', '', {
  name: `Admin ${suffix}`, email: `adv-${suffix}@test.local`, password: 'secret12', company_name: `Empresa-${suffix}`, accept_terms: true, demo, ...extra,
})).data;

const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
const columns = (table) => all(`PRAGMA table_info(${table})`);
const tenantTables = tables.filter((t) => columns(t).some((c) => c.name === 'company_id'));
const snapshot = (cid) => tenantTables.map((t) => `${t}:${crypto.createHash('md5').update(JSON.stringify(all(`SELECT * FROM ${t} WHERE company_id=? ORDER BY 1`, cid))).digest('hex')}`).join('|');
const MARK = 'ZZA';
const TEXT_COLUMNS = new Set(['name', 'description', 'number', 'notes', 'reference', 'title', 'label', 'detail', 'address', 'trade_name', 'footer', 'terms']);
const BINARY = /pdf|csv|xml|octet|image|spreadsheet|zip/i;

let a, b, cidA, cidB, ids;
function await_period() { for (let m = 1; m <= 12; m++) run("INSERT OR IGNORE INTO closing_periods (company_id,year,month,status) VALUES (?,?,?,'open')", cidA, 2026, m); ids.period = get('SELECT id FROM closing_periods WHERE company_id=? ORDER BY id LIMIT 1', cidA).id; }
function seed() {
  // Cada fila de texto de A recibe un marcador único: cualquier rastro en una respuesta de B es una fuga.
  for (const table of tenantTables) {
    for (const col of columns(table).filter((c) => TEXT_COLUMNS.has(c.name) && /TEXT|CHAR/i.test(c.type || 'TEXT'))) {
      try { run(`UPDATE ${table} SET ${col.name}='${MARK}-${table}-'||id WHERE company_id=? AND ${col.name} IS NOT NULL AND ${col.name}<>''`, cidA); } catch (error) { if (process.env.DEBUG_SEED) console.error(table, col.name, error.message); }
    }
  }
  run(`UPDATE companies SET name='${MARK}-company', rnc='131999999' WHERE id=?`, cidA);
  const first = (sql, ...p) => get(sql, ...p)?.id;
  ids = {
    contact: first('SELECT id FROM contacts WHERE company_id=? AND is_client=1 ORDER BY id LIMIT 1', cidA),
    provider: first('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 ORDER BY id LIMIT 1', cidA),
    item: first("SELECT id FROM items WHERE company_id=? AND type='product' ORDER BY id LIMIT 1", cidA),
    bank: first('SELECT id FROM bank_accounts WHERE company_id=? ORDER BY id LIMIT 1', cidA),
    tax: first('SELECT id FROM taxes WHERE company_id=? ORDER BY id LIMIT 1', cidA),
    warehouse: first('SELECT id FROM warehouses WHERE company_id=? ORDER BY id LIMIT 1', cidA),
    category: first('SELECT id FROM expense_categories WHERE company_id=? ORDER BY id LIMIT 1', cidA),
    template: first("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' ORDER BY id LIMIT 1", cidA),
    priceList: first('SELECT id FROM price_lists WHERE company_id=? ORDER BY id LIMIT 1', cidA),
    costCenter: insert('cost_centers', { company_id: cidA, code: 'ZA', name: 'Centro A', active: 1 }),
    profile: first("SELECT id FROM role_profiles WHERE company_id=? AND name<>'Administrador' ORDER BY id LIMIT 1", cidA),
    account: first('SELECT id FROM accounts WHERE company_id=? ORDER BY id LIMIT 1', cidA),
  };
  ids.openingBatch = insert('opening_balance_batches', { company_id: cidA, kind: 'receivable', cut_off_date: '2026-01-01',
    control_account_id: first("SELECT id FROM accounts WHERE company_id=? AND system_key='receivable'", cidA),
    counter_account_id: first("SELECT id FROM accounts WHERE company_id=? AND system_key='opening'", cidA), notes: `${MARK}-apertura` });
  ids.invoice = insert('sales_docs', { company_id: cidA, doc_type: 'invoice', number: `${MARK}-FACT`, contact_id: ids.contact, date: '2026-01-05', status: 'open', subtotal: 100, tax: 0, total: 100, paid: 0, share_token: 'ZZAsharetoken0123456789abcdef' });
  insert('sales_doc_lines', { doc_id: ids.invoice, item_id: ids.item, description: `${MARK}-linea`, quantity: 1, price: 100, subtotal: 100, tax_amount: 0, total: 100 });
  ids.bill = insert('purchase_docs', { company_id: cidA, doc_type: 'bill', number: `${MARK}-COMPRA`, contact_id: ids.provider, date: '2026-01-05', status: 'open', subtotal: 50, tax: 0, total: 50, paid: 0 });
  ids.payment = insert('payments', { company_id: cidA, direction: 'in', number: `${MARK}-PAGO`, contact_id: ids.contact, account_id: ids.bank, date: '2026-01-06', amount: 10, status: 'open' });
  ids.bankTx = insert('bank_transactions', { company_id: cidA, account_id: ids.bank, date: '2026-01-06', description: `${MARK}-mov`, amount: 9, ref_type: 'manual', reconciled: 0 });
  ids.userA = insert('users', { company_id: cidA, name: `${MARK}-usuario`, email: 'adv-a-user@test.local', password_hash: 'x', role: 'user', active: 1 });
  await_period();
  ids.recurring = insert('recurring_docs', { company_id: cidA, kind: 'invoice', contact_id: ids.contact, template_id: ids.template, frequency_unit: 'month', frequency_every: 1, start_date: '2026-01-01', next_date: '2999-01-01', active: 1, data: '{"lines":[]}', payment_term_days: 0, generate_as: 'draft', created_by: 1 });
}

test('preparación: dos empresas con datos sintéticos marcados', async () => {
  a = await register('a', true);
  b = await register('b', false);
  assert.ok(a?.token && b?.token, JSON.stringify({ a, b }));
  cidA = a.user.company_id; cidB = b.user.company_id;
  seed();
  assert.ok(Object.values(ids).every(Number.isInteger), JSON.stringify(ids));
  const marked = get(`SELECT COUNT(*) n FROM contacts WHERE company_id=? AND name LIKE '${MARK}%'`, cidA).n;
  assert.ok(marked > 0, `contactos marcados: ${marked}; ejemplo: ${JSON.stringify(all('SELECT name FROM contacts WHERE company_id=? LIMIT 2', cidA))}`);
});

// ---------------------------------------------------------------- 1 y 2: lecturas
function discoverRoutes() {
  const routes = [];
  const walk = (layers, prefix) => {
    for (const layer of layers || []) {
      if (layer.route) for (const method of Object.keys(layer.route.methods)) routes.push([method.toUpperCase(), prefix + layer.route.path]);
      else if (layer.handle?.stack) walk(layer.handle.stack, prefix + (layer.path || ''));
    }
  };
  for (const [prefix, router] of mounts) walk(router.stack, prefix);
  return routes;
}
const SKIP_PUBLIC = /^\/api\/(auth|health|public)/;
const DOC_TYPES = ['invoice', 'quote', 'order', 'credit_note', 'sales_debit_note', 'bill', 'minor_expense', 'debit_note', 'purchase_order', 'in', 'out'];

test('B no recibe datos de A en ninguna lectura: JSON, binarios, cabeceras y filtros manipulados', async () => {
  const routes = discoverRoutes().filter(([m, p]) => m === 'GET' && !SKIP_PUBLIC.test(p) && !/\/backups/.test(p));
  assert.ok(routes.length > 80, `rutas GET descubiertas: ${routes.length}`);
  const idValues = Object.values(ids);
  const problems = [];
  let calls = 0;
  const inspect = (label, r, withParams = false) => {
    calls++;
    if (r.status >= 500) problems.push(`${label} → ${r.status} (5xx)`);
    if (r.status < 300 && r.body.includes(MARK)) problems.push(`${label} → contiene marcador de A`);
    if (withParams && r.status < 300 && BINARY.test(String(r.headers['content-type'] || '')) && r.bytes > 0) problems.push(`${label} → entrega archivo (${r.headers['content-type']}, ${r.bytes} B) con id/filtro de A`);
    for (const [h, v] of Object.entries(r.headers)) if (String(v).includes(MARK)) problems.push(`${label} → cabecera ${h} con marcador de A`);
  };
  for (const [, p] of routes) {
    const params = [...p.matchAll(/:(\w+)/g)].map((m) => m[1]);
    const choices = (n) => (/type|direction|kind/.test(n) ? DOC_TYPES : /file|key/.test(n) ? ['x'] : idValues);
    const combos = params.reduce((acc, n) => acc.flatMap((c) => choices(n).map((v) => ({ ...c, [n]: v }))), [{}]).slice(0, 60);
    for (const c of combos) {
      const url = p.replace(/:(\w+)/g, (_, n) => encodeURIComponent(c[n]));
      inspect(`GET ${url}`, await request('GET', url, b.token), params.length > 0);
    }
    if (!params.length) {
      // Parámetros de empresa y filtros con ids de A, y cabeceras de empresa falsificadas.
      for (const q of [`?company_id=${cidA}`, `?cid=${cidA}`, `?tenant=${cidA}`, `?contact_id=${ids.contact}&account_id=${ids.bank}&warehouse_id=${ids.warehouse}&item_id=${ids.item}`]) inspect(`GET ${p}${q}`, await request('GET', p + q, b.token));
      inspect(`GET ${p} (cabeceras)`, await request('GET', p, b.token, undefined, { headers: { 'x-company-id': String(cidA), 'x-tenant-id': String(cidA), 'x-forwarded-company': String(cidA) } }));
    }
  }
  if (process.env.DEBUG_COUNT) console.error('LECTURAS', routes.length, 'rutas', calls, 'peticiones');
  assert.deepEqual(problems.slice(0, 25), [], `${problems.length} fuga(s)`);
  // Control positivo: la misma detección SÍ encuentra los marcadores cuando consulta A. Sin esto, un test verde podría ser ciego.
  let seenForA = 0;
  for (const [, p] of routes.filter(([, path]) => !/:/.test(path))) if ((await request('GET', p, a.token)).body.includes(MARK)) seenForA++;
  assert.ok(seenForA >= 10, `los marcadores de A aparecen en ${seenForA} listados propios; el detector funciona`);
});

test('exportación de datos de la empresa: A exporta lo suyo, B no recibe nada de A y solo un admin con contraseña puede', async () => {
  const exportOf = (token, password) => request('GET', '/api/account/export', token, undefined, { headers: password ? { 'x-account-password': password } : {} });
  assert.equal((await exportOf(b.token)).status >= 400, true, 'sin contraseña se rechaza');
  const mineB = await exportOf(b.token, 'secret12');
  assert.equal(mineB.status, 200, mineB.body.slice(0, 120));
  assert.equal(mineB.data.company_id, cidB);
  assert.ok(!mineB.body.includes(MARK), 'la exportación de B no contiene datos de A');
  const mineA = await exportOf(a.token, 'secret12');
  assert.equal(mineA.status, 200);
  assert.ok(mineA.body.includes(MARK), 'control positivo: la exportación de A contiene lo suyo');
  assert.ok(!/Empresa-b|adv-b@/.test(mineA.body), 'la exportación de A no contiene datos de B');
  assert.ok(!/password_hash|token_hash|secret_enc|cert_p12/.test(mineA.body), 'sin hashes, tokens ni certificados');
  const cashier = await userOfB('adv-b-cajero-export@test.local', 'cashier');
  assert.equal((await exportOf(cashier.token, 'secret12')).status, 403, 'un no-administrador no exporta');
});

test('el cuerpo con company_id/cid de A no cambia la empresa de lo creado por B', async () => {
  const before = snapshot(cidA);
  const contactB = await request('POST', '/api/contacts', b.token, { name: 'Cliente de B', is_client: 1, company_id: cidA, cid: cidA });
  assert.ok(contactB.status < 300, contactB.body);
  assert.equal(get('SELECT company_id FROM contacts WHERE id=?', contactB.data.id).company_id, cidB);
  const warehouse = await request('POST', '/api/warehouses', b.token, { name: 'Almacén de B', company_id: cidA });
  if (warehouse.status < 300) assert.equal(get('SELECT company_id FROM warehouses WHERE id=?', warehouse.data.id).company_id, cidB);
  assert.equal(snapshot(cidA), before);
});

// ---------------------------------------------------------------- 3: mutaciones realistas
test('B no puede mutar datos de A con cuerpos válidos (404/403/400 y A intacta)', async () => {
  const bContact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cidB).id;
  const bProvider = get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1', cidB).id;
  const bBank = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', cidB).id;
  const line = (extra = {}) => ({ description: 'x', quantity: 1, price: 1, ...extra });
  const cases = [
    ['PUT', `/api/contacts/${ids.contact}`, { name: 'Robado', is_client: 1 }],
    ['DELETE', `/api/contacts/${ids.contact}`],
    ['PUT', `/api/items/${ids.item}`, { name: 'Robado', price: 1, type: 'product' }],
    ['DELETE', `/api/items/${ids.item}`],
    ['PUT', `/api/items/${ids.item}/image`, { image: 'data:image/png;base64,iVBORw0KGgo=' }],
    ['DELETE', `/api/items/${ids.item}/image`],
    ['PUT', `/api/taxes/${ids.tax}`, { name: 'Robado', percentage: 99 }],
    ['DELETE', `/api/taxes/${ids.tax}`],
    ['PUT', `/api/warehouses/${ids.warehouse}`, { name: 'Robado' }],
    ['DELETE', `/api/warehouses/${ids.warehouse}`],
    ['PUT', `/api/number-templates/${ids.template}`, { name: 'Robado', prefix: 'X', next_number: 1 }],
    ['PUT', `/api/price-lists/${ids.priceList}`, { name: 'Robado' }],
    ['PUT', `/api/cost-centers/${ids.costCenter}`, { name: 'Robado' }],
    ['PUT', `/api/expense-categories/${ids.category}`, { name: 'Robado' }],
    ['PUT', `/api/bank-accounts/${ids.bank}`, { name: 'Robado', type: 'bank' }],
    ['DELETE', `/api/bank-accounts/${ids.bank}`],
    ['POST', `/api/bank-transactions/${ids.bankTx}/reconcile`, {}],
    ['DELETE', `/api/bank-transactions/${ids.bankTx}`],
    ['POST', `/api/sales/invoice/${ids.invoice}/void`, { reason: 'x' }],
    ['PUT', `/api/sales/invoice/${ids.invoice}`, { contact_id: bContact, lines: [line()] }],
    ['DELETE', `/api/sales/invoice/${ids.invoice}`],
    ['POST', `/api/sales/invoice/${ids.invoice}/share`, { channel: 'link' }],
    ['DELETE', `/api/sales/invoice/${ids.invoice}/share`],
    ['POST', `/api/sales/invoice/${ids.invoice}/email`, { to: 'x@test.local' }],
    ['POST', `/api/purchases/bill/${ids.bill}/void`, { reason: 'x' }],
    ['PUT', `/api/purchases/bill/${ids.bill}`, { contact_id: bProvider, lines: [line({ category_id: ids.category })] }],
    ['DELETE', `/api/purchases/bill/${ids.bill}`],
    ['POST', `/api/payments/in/${ids.payment}/void`, {}],
    ['POST', `/api/returns/invoice/${ids.invoice}`, { lines: [{ line_id: 1, quantity: 1 }] }],
    ['POST', `/api/ecf/${ids.invoice}/sign`, {}],
    ['POST', `/api/ecf/${ids.invoice}/send`, {}],
    ['POST', `/api/ecf/${ids.invoice}/check`, {}],
    ['PUT', `/api/users/${ids.userA}`, { role: 'admin', active: 0, name: 'Robado' }],
    ['POST', `/api/users/${ids.userA}/reset-password`, {}],
    ['POST', `/api/users/${ids.userA}/resend-invitation`, {}],
    ['PUT', `/api/profiles/${ids.profile}`, { name: 'Robado', permissions: {} }],
    ['DELETE', `/api/profiles/${ids.profile}`],
    ['PUT', `/api/recurring/${ids.recurring}`, { active: 0 }],
    ['POST', `/api/recurring/${ids.recurring}/run`, {}],
    ['DELETE', `/api/recurring/${ids.recurring}`],
    ['POST', `/api/pos/shifts/${ids.invoice}/close`, { counted_cash: 0 }],
    ['POST', `/api/pos/sales/${ids.invoice}/share`, {}],
    ['POST', `/api/pos/sales/${ids.invoice}/email`, { to: 'x@test.local' }],
    ['PUT', `/api/opening-balances/batches/${ids.openingBatch}/lines`, { lines: [] }],
    ['POST', `/api/opening-balances/batches/${ids.openingBatch}/preview`, {}],
    ['POST', `/api/opening-balances/batches/${ids.openingBatch}/confirm`, {}],
    ['POST', `/api/opening-balances/batches/${ids.openingBatch}/reverse`, { reason: 'intruso' }],
    ['POST', `/api/opening-balances/batches/${ids.openingBatch}/documents/${ids.invoice}/adjust`, { amount: 1, date: '2026-01-01', reason: 'intruso' }],
    ['POST', `/api/accounting/closing-periods/${ids.period}/toggle`, {}],
    ['DELETE', `/api/accounting/accounts/${ids.account}`],
    ['PUT', `/api/accounting/accounts/${ids.account}`, { name: 'Robado' }],
    ['DELETE', `/api/accounting/entries/${ids.account}`],
    // Creación en B apuntando a recursos de A (claves foráneas cruzadas con cuerpos válidos).
    ['POST', '/api/sales/invoice', { contact_id: ids.contact, lines: [line()] }],
    ['POST', '/api/sales/invoice', { contact_id: bContact, template_id: ids.template, lines: [line()] }],
    ['POST', '/api/sales/invoice', { contact_id: bContact, warehouse_id: ids.warehouse, lines: [line()] }],
    ['POST', '/api/sales/invoice', { contact_id: bContact, price_list_id: ids.priceList, lines: [line()] }],
    ['POST', '/api/sales/invoice', { contact_id: bContact, cost_center_id: ids.costCenter, lines: [line()] }],
    ['POST', '/api/sales/invoice', { contact_id: bContact, lines: [line({ item_id: ids.item })] }],
    ['POST', '/api/sales/invoice', { contact_id: bContact, lines: [line({ tax_id: ids.tax })] }],
    ['POST', '/api/sales/credit_note', { contact_id: bContact, related_id: ids.invoice, lines: [line()] }],
    ['POST', '/api/purchases/bill', { contact_id: ids.provider, lines: [line({ category_id: ids.category })] }],
    ['POST', '/api/purchases/minor_expense', { account_id: ids.bank, lines: [line({ category_id: ids.category })] }],
    ['POST', '/api/payments/in', { account_id: bBank, contact_id: bContact, allocations: [{ doc_id: ids.invoice, amount: 1 }] }],
    ['POST', '/api/payments/in', { account_id: ids.bank, contact_id: bContact, allocations: [{ doc_id: 0, amount: 1 }] }],
    ['POST', '/api/payments/out', { account_id: bBank, contact_id: bProvider, allocations: [{ doc_id: ids.bill, amount: 1 }] }],
    ['POST', `/api/advances/in/${ids.payment}/apply`, { allocations: [{ doc_id: ids.invoice, amount: 1 }] }],
    ['POST', '/api/inventory-adjustments', { warehouse_id: ids.warehouse, lines: [{ item_id: ids.item, quantity: 1, unit_cost: 1 }] }],
    ['POST', '/api/recurring', { kind: 'invoice', contact_id: ids.contact, template_id: ids.template, frequency_unit: 'month', frequency_every: 1, next_date: '2999-01-01', lines: [line()] }],
    ['POST', '/api/bank-transactions', { account_id: ids.bank, date: '2026-01-01', amount: 1, description: 'x' }],
    ['POST', `/api/bank-accounts/${ids.bank}/statement`, { rows: [] }],
    ['POST', `/api/bank-accounts/${ids.bank}/reconcile-batch`, { ids: [ids.bankTx] }],
    ['POST', '/api/pos/registers', { name: 'Caja', warehouse_id: ids.warehouse }],
    ['POST', '/api/users', { name: 'Intruso', email: 'adv-intruso@test.local', profile_id: ids.profile }],
  ];
  const before = snapshot(cidA);
  const beforeB = all("SELECT 'x' FROM sqlite_master").length; // sentinel para evitar optimizaciones
  const failures = [];
  for (const [index, [method, url, body]] of cases.entries()) {
    const r = await request(method, url, b.token, body);
    if (r.status < 400 || r.status >= 500) failures.push(`#${index} ${method} ${url} ${JSON.stringify(body || {}).slice(0, 120)} → ${r.status} ${r.body.slice(0, 80)}`);
    if (r.body.includes(MARK)) failures.push(`${method} ${url} → respuesta con marcador de A`);
  }
  assert.ok(beforeB > 0);
  assert.deepEqual(failures, [], 'las mutaciones con ids de A deben rechazarse con 4xx');
  assert.equal(snapshot(cidA), before, 'los datos de A no cambiaron');
  assert.equal(get('SELECT COUNT(*) n FROM recurring_docs WHERE id=?', ids.recurring).n, 1, 'la recurrencia de A sigue existiendo');
  const crossed = [];
  for (const tb of tenantTables) for (const f of all(`PRAGMA foreign_key_list(${tb})`)) {
    if (!columns(f.table).some((c) => c.name === 'company_id')) continue;
    const n = all(`SELECT c.rowid FROM ${tb} c JOIN ${f.table} p ON p.id=c.${f.from} WHERE c.company_id=? AND p.company_id=?`, cidB, cidA).length;
    if (n) crossed.push(`${tb}.${f.from}→${f.table}: ${n}`);
  }
  assert.deepEqual(crossed, [], 'ninguna fila de B apunta a datos de A');
});

// ---------------------------------------------------------------- 4: sesiones y permisos
async function userOfB(email, role = 'user') {
  const id = insert('users', { company_id: cidB, name: `U ${email}`, email, password_hash: await hashPassword('secret12'), role, active: 1, email_verified_at: new Date().toISOString() });
  const login = await request('POST', '/api/auth/login', '', { email, password: 'secret12' });
  assert.ok(login.data?.token, login.body);
  return { id, token: login.data.token };
}
test('sesiones: desactivar, cambiar rol y revocar permisos surten efecto en la siguiente petición', async () => {
  const user = await userOfB('adv-b-sesion@test.local');
  assert.equal((await request('GET', '/api/contacts', user.token)).status, 200);
  // Cambio de rol a cajero: pierde Contactos de inmediato.
  assert.equal((await request('PUT', `/api/users/${user.id}`, b.token, { role: 'cashier' })).status, 200);
  assert.equal((await request('GET', '/api/contacts', user.token)).status, 403);
  // Perfil personalizado y revocación.
  const profile = await request('POST', '/api/profiles', b.token, { name: 'Solo lectura contactos', permissions: { contacts: 'read' } });
  assert.ok(profile.status < 300, profile.body);
  assert.equal((await request('PUT', `/api/users/${user.id}`, b.token, { profile_id: profile.data.id })).status, 200);
  assert.equal((await request('GET', '/api/contacts', user.token)).status, 200);
  assert.equal((await request('PUT', `/api/profiles/${profile.data.id}`, b.token, { name: 'Solo lectura contactos', permissions: { contacts: 'none' } })).status, 200);
  assert.equal((await request('GET', '/api/contacts', user.token)).status, 403, 'la revocación del perfil es inmediata');
  // Desactivación.
  assert.equal((await request('PUT', `/api/users/${user.id}`, b.token, { active: 0 })).status, 200);
  assert.equal((await request('GET', '/api/auth/me', user.token)).status, 401, 'usuario desactivado pierde la sesión');
  assert.equal((await request('POST', '/api/auth/login', '', { email: 'adv-b-sesion@test.local', password: 'secret12' })).status, 401);
});
test('sesiones: logout, vencimiento y cambio de contraseña invalidan tokens', async () => {
  const user = await userOfB('adv-b-token@test.local');
  const second = (await request('POST', '/api/auth/login', '', { email: 'adv-b-token@test.local', password: 'secret12' })).data.token;
  assert.equal((await request('GET', '/api/auth/me', user.token)).status, 200);
  await request('POST', '/api/auth/logout', user.token, {});
  assert.equal((await request('GET', '/api/auth/me', user.token)).status, 401, 'token usado tras logout');
  run("UPDATE sessions SET expires_at=? WHERE token_hash=?", new Date(Date.now() - 1000).toISOString(), crypto.createHash('sha256').update(second).digest('hex'));
  const expired = await request('GET', '/api/auth/me', second);
  assert.equal(expired.status, 401, 'el token vencido se rechaza');
  const third = (await request('POST', '/api/auth/login', '', { email: 'adv-b-token@test.local', password: 'secret12' })).data.token;
  const fourth = (await request('POST', '/api/auth/login', '', { email: 'adv-b-token@test.local', password: 'secret12' })).data.token;
  const changed = await request('POST', '/api/auth/change-password', third, { current_password: 'secret12', new_password: 'secret34x' });
  assert.equal(changed.status, 200, changed.body);
  assert.equal((await request('GET', '/api/auth/me', fourth)).status, 401, 'otras sesiones se cierran al cambiar contraseña');
  assert.equal((await request('GET', '/api/auth/me', third)).status, 200);
});
test('un token de A nunca sirve como identidad de B y un token inventado se rechaza', async () => {
  assert.equal((await request('GET', '/api/auth/me', 'x'.repeat(64))).status, 401);
  assert.equal((await request('GET', '/api/auth/me', '')).status, 401);
  const me = await request('GET', '/api/auth/me', a.token);
  assert.equal(me.data.company.id, cidA);
  const meB = await request('GET', '/api/auth/me', b.token);
  assert.equal(meB.data.company.id, cidB);
  assert.ok(!meB.body.includes(MARK));
});

// ---------------------------------------------------------------- 6: superadministración y superficie pública
test('un administrador de empresa no accede a plataforma ni a soporte de otras empresas', async () => {
  process.env.PLATFORM_ADMIN_EMAILS = 'superadmin-que-no-es-b@test.local';
  try {
    for (const url of ['/api/platform/companies', '/api/platform/summary', '/api/platform/support/tickets', '/api/platform/audit', '/api/platform/backups', '/api/platform/plans', '/api/platform/reviews']) {
      const r = await request('GET', url, b.token);
      assert.equal(r.status, 403, `${url} → ${r.status}`);
    }
    assert.equal((await request('GET', '/api/backups', b.token)).status, 403);
    assert.equal((await request('GET', '/api/backups/devs_erp-20260101-000000.db/download', b.token)).status, 403);
    assert.equal((await request('POST', '/api/platform/companies/' + cidA + '/purge', b.token, {})).status, 403);
    // Tickets de soporte: cada empresa solo ve los suyos.
    const ticket = await request('POST', '/api/support/tickets', a.token, { subject: `${MARK} ticket`, message: `${MARK} mensaje` });
    if (ticket.status < 300) {
      assert.ok(!(await request('GET', '/api/support/tickets', b.token)).body.includes(MARK));
      assert.ok([403, 404].includes((await request('GET', `/api/support/tickets/${ticket.data.ticket.id}`, b.token)).status));
      assert.ok([403, 404].includes((await request('POST', `/api/support/tickets/${ticket.data.ticket.id}/messages`, b.token, { message: 'intruso' })).status));
      assert.ok([403, 404].includes((await request('POST', `/api/support/tickets/${ticket.data.ticket.id}/close`, b.token, {})).status));
    }
  } finally { delete process.env.PLATFORM_ADMIN_EMAILS; }
});
test('enlace público: solo entrega el documento de su token y no filtra otros', async () => {
  const ok = await request('GET', '/api/public/docs/ZZAsharetoken0123456789abcdef.pdf');
  assert.equal(ok.status, 200, ok.body.slice(0, 80));
  assert.match(String(ok.headers['content-type']), /pdf/);
  for (const bad of ['ZZAsharetoken0123456789abcdeX', 'x'.repeat(24), '../../etc/passwd', `${ids.invoice}`]) assert.equal((await request('GET', `/api/public/docs/${encodeURIComponent(bad)}.pdf`)).status, 404, bad);
  assert.equal((await request('GET', `/api/public/ecf/131999999/fe/recepcion/api/ecf`)).status >= 400, true);
});

// ---------------------------------------------------------------- 5: trabajos en segundo plano
test('recurrentes: el trabajo programado crea documentos solo dentro de la empresa dueña', async () => {
  const bContact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cidB).id;
  const bTemplate = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' LIMIT 1", cidB).id;
  const data = JSON.stringify({ lines: [{ description: 'Servicio', quantity: 1, price: 10 }] });
  const mk = (cid, contact, template) => insert('recurring_docs', { company_id: cid, kind: 'invoice', contact_id: contact, template_id: template, frequency_unit: 'month', frequency_every: 1, start_date: '2000-01-01', next_date: '2000-01-01', end_date: '2000-01-02', active: 1, data, payment_term_days: 0, generate_as: 'draft', created_by: 1 });
  const ownB = mk(cidB, bContact, bTemplate);
  const tampered = mk(cidB, ids.contact, ids.template); // fila de B con contacto y numeración de A (manipulación directa en base)
  runDue();
  const docsB = all('SELECT company_id, contact_id FROM sales_docs WHERE recurring_id IN (?,?)', ownB, tampered);
  assert.ok(docsB.length >= 1, 'la recurrencia legítima sí genera');
  assert.ok(docsB.every((d) => d.company_id === cidB), 'todo lo generado pertenece a B');
  assert.equal(all('SELECT id FROM sales_docs WHERE recurring_id=?', tampered).length, 0, 'la fila con ids de A no genera documentos');
  assert.ok(get('SELECT last_error FROM recurring_docs WHERE id=?', tampered).last_error, 'queda registrado el rechazo');
  assert.equal(all('SELECT id FROM sales_docs WHERE company_id=? AND recurring_id IS NOT NULL AND contact_id NOT IN (SELECT id FROM contacts WHERE company_id=?)', cidB, cidB).length, 0);
});

test('initial-stock rechaza un ítem ajeno con 404 y conserva los datos de ambas empresas', async () => {
  const before = snapshot(cidA);
  const entriesB = get('SELECT COUNT(*) n FROM journal_entries WHERE company_id=?', cidB).n;
  const r = await request('POST', `/api/items/${ids.item}/initial-stock`, b.token, { quantity: 5, unit_cost: 1 });
  assert.equal(get('SELECT COUNT(*) n FROM journal_entries WHERE company_id=?', cidB).n, entriesB, 'tampoco crea asientos vacíos en B');
  assert.equal(snapshot(cidA), before, 'A no cambia (esto sí se cumple hoy)');
  assert.equal(r.status, 404, `status ${r.status}`);
});

test('initial-stock de ítem propio devuelve el ítem y registra el movimiento', async () => {
  const created = await request('POST', '/api/items', b.token, { type: 'product', name: 'Stock inicial propio', price: 10, cost: 4, track_inventory: 1 });
  assert.equal(created.status, 201, created.body);
  const r = await request('POST', `/api/items/${created.data.id}/initial-stock`, b.token, { quantity: 3, unit_cost: 4 });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.data.id, created.data.id);
  assert.equal(r.data.quantity, 3);
  assert.ok(get('SELECT 1 FROM inventory_movements WHERE item_id=?', created.data.id));
});

test('DELETE recurring devuelve 404 para ids ajenos e inexistentes y borra el propio', async () => {
  assert.equal((await request('DELETE', `/api/recurring/${ids.recurring}`, b.token)).status, 404);
  assert.ok(get('SELECT 1 FROM recurring_docs WHERE id=? AND company_id=?', ids.recurring, cidA));
  assert.equal((await request('DELETE', '/api/recurring/99999999', b.token)).status, 404);
  const contact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1', cidB).id;
  const ownId = insert('recurring_docs', { company_id: cidB, kind: 'invoice', contact_id: contact, frequency_unit: 'month', frequency_every: 1, start_date: '2999-01-01', next_date: '2999-01-01', active: 1, data: '{}', payment_term_days: 0, generate_as: 'draft', created_by: 1 });
  assert.equal((await request('DELETE', `/api/recurring/${ownId}`, b.token)).status, 200);
  assert.equal(get('SELECT COUNT(*) n FROM recurring_docs WHERE id=?', ownId).n, 0);
});

// ---------------------------------------------------------------- brechas conocidas (todo: fallan hoy a propósito)
test('respaldos globales: sin lista de superadministradores nadie entra y el superadministrador con 2FA sí, con auditoría', async () => {
  delete process.env.PLATFORM_ADMIN_EMAILS;
  for (const url of ['/api/backups', '/api/platform/backups', '/api/backups/devs_erp-20260101-000000.db/download']) assert.equal((await request('GET', url, b.token)).status, 403, `${url} sin lista`);
  assert.equal((await request('POST', '/api/backups', b.token, {})).status, 403, 'crear respaldo sin lista');
  // Superadministrador legítimo (sesión con 2FA verificada), con datos sintéticos.
  process.env.PLATFORM_ADMIN_EMAILS = 'superadmin-prueba@test.local';
  try {
    const superId = insert('users', { company_id: cidB, name: 'Super', email: 'superadmin-prueba@test.local', password_hash: 'x', role: 'admin', active: 1, email_verified_at: new Date().toISOString() });
    const token = newToken();
    insert('sessions', { token: hashToken(token), token_hash: hashToken(token), user_id: superId, expires_at: new Date(Date.now() + 3600000).toISOString(), mfa_verified_at: new Date().toISOString() });
    for (const base of ['/api/platform/backups', '/api/backups']) {
      const listed = await request('GET', base, token);
      assert.equal(listed.status, 200, `${base}: ${listed.body.slice(0, 100)}`);
    }
    const created = await request('POST', '/api/backups', token, {});
    assert.equal(created.status, 201, created.body.slice(0, 160));
    const download = await request('GET', `/api/backups/${created.data.file}/download`, token);
    assert.ok([200, 404].includes(download.status));
    const actions = all("SELECT action FROM platform_audit WHERE actor_user_id=?", superId).map((r) => r.action);
    for (const expected of ['platform.backup.listed', 'platform.backup.created']) assert.ok(actions.includes(expected), `auditoría de ${expected}: ${actions}`);
    // Sin 2FA verificada, aunque el correo esté en la lista, se rechaza.
    const weak = newToken();
    insert('sessions', { token: hashToken(weak), token_hash: hashToken(weak), user_id: superId, expires_at: new Date(Date.now() + 3600000).toISOString() });
    assert.equal((await request('GET', '/api/backups', weak)).status, 403);
    // Un administrador de empresa, aunque la lista exista, sigue sin acceso.
    assert.equal((await request('GET', '/api/backups', b.token)).status, 403);
  } finally { delete process.env.PLATFORM_ADMIN_EMAILS; }
});
test('registro rechaza RNC duplicado normalizado y permite RNC nuevo o vacío', async () => {
  const base = { name: 'Admin RNC', password: 'secret12', company_name: 'Empresa RNC', accept_terms: true };
  const reg = (email, rnc, ip) => request('POST', '/api/auth/register', '', { ...base, email, ...(rnc === undefined ? {} : { rnc }) }, { remoteAddress: ip });
  for (const [email, rnc, ip] of [['adv-impostor@test.local', '131-99999-9', '127.0.0.11'], ['adv-impostor2@test.local', '131999999', '127.0.0.12']]) {
    assert.equal((await reg(email, rnc, ip)).status, 409, 'el RNC de A ya está en uso');
  }
  assert.equal((await reg('adv-rnc-new@test.local', '222-333333-4', '127.0.0.13')).status, 201);
  assert.equal((await reg('adv-rnc-empty1@test.local', undefined, '127.0.0.14')).status, 201);
  assert.equal((await reg('adv-rnc-empty2@test.local', '', '127.0.0.15')).status, 201);
  assert.equal(get('SELECT rnc FROM companies WHERE id=?', cidA).rnc, '131999999', 'A permanece intacta');
});

test('PUT company rechaza RNC de otra empresa y permite conservar o vaciar el propio', async () => {
  assert.equal((await request('PUT', '/api/company', b.token, { rnc: '222333333' })).status, 200);
  const conflict = await request('PUT', '/api/company', b.token, { rnc: '131-99999-9' });
  assert.equal(conflict.status, 409, conflict.body);
  assert.equal(get('SELECT rnc FROM companies WHERE id=?', cidB).rnc, '222333333');
  const own = await request('PUT', '/api/company', b.token, { rnc: '222333333' });
  assert.equal(own.status, 200);
  assert.equal(own.data.rnc, '222333333');
  const empty = await request('PUT', '/api/company', b.token, { rnc: '' });
  assert.equal(empty.status, 200);
  assert.ok(!empty.data.rnc);
  assert.equal(get('SELECT rnc FROM companies WHERE id=?', cidA).rnc, '131999999', 'A permanece intacta');
});
// ---- MT-1: receptor e-CF. El EMISOR firma la semilla con SU certificado, así que su RNC no es el de la empresa receptora:
// lo que se exige es cadena de confianza (CA de la DGII) y que el certificado lleve un RNC que ate el token a ese contribuyente.
const RNC_RECEPTORA = '131999999';
function certificate({ cn, rnc, issuer }) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey; cert.serialNumber = String(Math.floor(Math.random() * 1e9) + 1);
  cert.validity.notBefore = new Date(Date.now() - 86400000); cert.validity.notAfter = new Date(Date.now() + 86400000 * 30);
  const subject = [{ name: 'commonName', value: cn }, ...(rnc ? [{ name: 'serialNumber', value: rnc }] : [])];
  cert.setSubject(subject);
  cert.setIssuer(issuer ? issuer.cert.subject.attributes : subject);
  cert.setExtensions([{ name: 'basicConstraints', cA: !issuer }]);
  cert.sign((issuer ? issuer.keys : keys).privateKey, forge.md.sha256.create());
  return { keys, cert, signer: { privateKey: forge.pki.privateKeyToPem(keys.privateKey), certPem: forge.pki.certificateToPem(cert) } };
}
const ecfXml = (emisor, comprador, encf) => `<?xml version="1.0" encoding="utf-8"?><ECF><Encabezado><Version>1.0</Version><IdDoc><TipoeCF>31</TipoeCF><eNCF>${encf}</eNCF></IdDoc><Emisor><RNCEmisor>${emisor}</RNCEmisor><RazonSocialEmisor>Emisor SRL</RazonSocialEmisor><FechaEmision>01-10-2026</FechaEmision></Emisor><Comprador><RNCComprador>${comprador}</RNCComprador></Comprador><Totales><MontoTotal>1180.00</MontoTotal></Totales></Encabezado></ECF>`;
async function authenticate(signer, base = `/api/public/ecf/${RNC_RECEPTORA}/fe`) {
  const { signXml } = await import('../src/routes/ecf.js');
  const seed = await request('GET', `${base}/autenticacion/api/semilla`);
  if (seed.status !== 200) return seed;
  const value = seed.body.match(/<valor>([^<]+)<\/valor>/)[1];
  const signed = signXml(`<SemillaModel><valor>${value}</valor></SemillaModel>`, signer).signed;
  return request('POST', `${base}/autenticacion/api/validarsemilla`, '', undefined, { raw: signed, contentType: 'application/xml' });
}
test('receptor e-CF en producción: sin CA configurada se deshabilita (falla cerrado)', async () => {
  const savedEnv = process.env.NODE_ENV;
  delete process.env.ECF_TRUSTED_CA_PEM_DIR;
  process.env.NODE_ENV = 'production';
  try {
    for (const url of [`/api/public/ecf/${RNC_RECEPTORA}/fe/autenticacion/api/semilla`, `/api/public/ecf/${RNC_RECEPTORA}/fe/recepcion/api/ecf`]) {
      const r = await request(url.includes('semilla') ? 'GET' : 'POST', url, '', undefined, url.includes('semilla') ? {} : { raw: '<x/>', contentType: 'application/xml' });
      assert.equal(r.status, 503, `${url} → ${r.status}`);
    }
  } finally { process.env.NODE_ENV = savedEnv; }
});
test('receptor e-CF con CA: rechaza autofirmados y certificados sin RNC; ata el token al RNC del emisor', async () => {
  const ca = certificate({ cn: 'CA de prueba', rnc: null });
  const caDir = path.join(tempDir, 'ca'); mkdirSync(caDir, { recursive: true });
  writeFileSync(path.join(caDir, 'ca.pem'), forge.pki.certificateToPem(ca.cert));
  process.env.ECF_TRUSTED_CA_PEM_DIR = caDir;
  try {
    // 1. Certificado autofirmado (el ataque original): ya no obtiene token.
    const selfSigned = certificate({ cn: 'Autofirmado', rnc: '130000010' });
    assert.equal((await authenticate(selfSigned.signer)).status, 400, 'autofirmado fuera de la CA');
    // 2. Certificado emitido por la CA pero sin RNC: no se puede atar a un contribuyente.
    const noRnc = certificate({ cn: 'Sin RNC', rnc: null, issuer: ca });
    assert.equal((await authenticate(noRnc.signer)).status, 400, 'sin RNC en el certificado');
    // 3. Certificado válido (cadena de la CA + RNC): obtiene token atado a su RNC.
    const issuerRnc = '130000010'; const otherRnc = '130000028';
    const valid = certificate({ cn: 'Emisor legítimo', rnc: issuerRnc, issuer: ca });
    const auth = await authenticate(valid.signer);
    assert.equal(auth.status, 200, auth.body);
    const token = auth.data.token;
    assert.equal(get('SELECT signer_rnc FROM ecf_receiver_auth WHERE value=?', token).signer_rnc, issuerRnc);
    // 4. El token solo sirve para documentos de ese mismo emisor: documento de otro RNC firmado con otro certificado válido → acuse "no recibido" (firma).
    const { signXml } = await import('../src/routes/ecf.js');
    const company = get('SELECT id FROM companies WHERE id=?', cidA);
    const settings = JSON.parse(get('SELECT ecf_settings FROM companies WHERE id=?', company.id).ecf_settings || '{}');
    if (!settings.cert_p12) { // el receptor necesita su propio certificado para firmar el acuse
      const own = certificate({ cn: 'Receptor', rnc: RNC_RECEPTORA, issuer: ca });
      const p12 = forge.util.encode64(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(own.keys.privateKey, [own.cert], 'clave', { algorithm: '3des' })).getBytes());
      const { encryptSecret } = await import('../src/secrets.js');
      run('UPDATE companies SET ecf_settings=? WHERE id=?', JSON.stringify({ ...settings, cert_p12: encryptSecret(p12), cert_password: encryptSecret('clave') }), company.id);
    }
    const other = certificate({ cn: 'Otro emisor', rnc: otherRnc, issuer: ca });
    const send = (xml) => request('POST', `/api/public/ecf/${RNC_RECEPTORA}/fe/recepcion/api/ecf`, token, undefined, { raw: xml, contentType: 'application/xml' });
    const motive = (r) => r.body.match(/<CodigoMotivoNoRecibido>(\d)</)?.[1];
    const okDoc = await send(signXml(ecfXml(issuerRnc, RNC_RECEPTORA, 'E310000000101'), valid.signer).signed);
    assert.equal(okDoc.status, 200, okDoc.body.slice(0, 200));
    assert.equal(motive(okDoc), undefined, 'el emisor del token sí puede enviar su documento');
    const impersonated = await send(signXml(ecfXml(otherRnc, RNC_RECEPTORA, 'E310000000102'), other.signer).signed);
    assert.equal(motive(impersonated), '2', 'un token de otro emisor no recibe documentos de un tercero');
    const spoofed = await send(signXml(ecfXml(otherRnc, RNC_RECEPTORA, 'E310000000103'), valid.signer).signed);
    assert.equal(motive(spoofed), '2', 'firmar con un certificado distinto al RNCEmisor se rechaza');
    assert.equal(all("SELECT id FROM ecf_received WHERE company_id=? AND encf IN ('E310000000102','E310000000103')", company.id).length, 0, 'nada inyectado');
    // Aprobación comercial: sin token no entra.
    assert.equal((await request('POST', `/api/public/ecf/${RNC_RECEPTORA}/fe/aprobacioncomercial/api/ecf`, '', undefined, { raw: '<ACECF/>', contentType: 'application/xml' })).status, 401);
  } finally { delete process.env.ECF_TRUSTED_CA_PEM_DIR; }
});

test.after(() => rmSync(tempDir, { recursive: true, force: true }));
