import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-tenant-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');

function makeResponse(resolve, reject) {
  const res = Object.create(app.response);
  Object.assign(res, {
    statusCode: 200, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    removeHeader(name) { delete this.headers[name]; },
    writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
    write() {}, end(chunk) {
      const raw = String(chunk || '');
      try { resolve({ status: this.statusCode, headers: this.headers, data: JSON.parse(raw || 'null') }); }
      catch { resolve({ status: this.statusCode, headers: this.headers, data: raw }); }
    },
  });
  return res;
}
function request(method, url, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    app.handle(req, makeResponse(resolve, reject), reject);
  });
}
async function register(suffix) {
  const result = await request('POST', '/auth/register', '', { name: 'Admin', email: `tenant-${suffix}@test.local`, password: 'secret-pass-1', company_name: `Empresa ${suffix}`, accept_terms: true });
  assert.equal(result.status, 201);
  return result.data;
}

// Rutas sin sesión que transportan identificadores propios de flujos externos:
// health, auth, receptor e-CF por RNC y enlaces compartidos por token. Su autorización
// es deliberadamente distinta y se valida en los tests específicos de cada flujo.
const ROUTE_EXEMPTIONS = new Set([
  'GET /api/health', 'POST /api/auth/register', 'POST /api/auth/login',
  'GET /api/public/ecf/:rnc/fe/autenticacion/api/semilla',
  'POST /api/public/ecf/:rnc/fe/autenticacion/api/validacioncertificado',
  'POST /api/public/ecf/:rnc/fe/autenticacion/api/validarsemilla',
  'POST /api/public/ecf/:rnc/fe/recepcion/api/ecf', 'POST /api/public/ecf/:rnc/fe/aprobacioncomercial/api/ecf',
  'GET /api/public/rnc/:rnc', 'GET /api/public/docs/:token', 'GET /api/public/portal/docs/:token',
  'POST /api/public/portal/docs/:token/payment-report', 'GET /api/public/portal/docs/:token/statement',
]);
function discoveredRoutes() {
  const stack = app.router?.stack || app._router?.stack || [];
  const found = [];
  const walk = (layers, prefix = '') => {
    for (const layer of layers || []) {
      if (layer.route) {
        const routePath = `${prefix}${layer.route.path}`;
        for (const method of Object.keys(layer.route.methods)) found.push(`${method.toUpperCase()} ${routePath}`);
      } else if (layer.handle?.stack) {
        const mount = layer.regexp?.fast_slash ? '' : (layer.path || '');
        walk(layer.handle.stack, prefix + mount);
      }
    }
  };
  walk(stack);
  return found;
}

test('aislamiento entre empresas: rutas registradas y accesos por ID/clave foránea', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const routes = discoveredRoutes();
  assert.ok(routes.length > 0, 'Se encontró el router Express para descubrir rutas.');
  // 176 rutas del WIP + renovación/revocación de seguimiento; A/B en antigravity-modules.test.js.
  const withId = routes.filter((route) => route.split(' ')[1].split('/').some((part) => part.startsWith(':')));
  // Express 5 no conserva el prefijo de montaje en la capa de router. Este inventario
  // evita que aparezca una nueva ruta con parámetro sin actualizar explícitamente la auditoría.
  // Las rutas de portal público y PDF se autorizan con token aleatorio revocable y caducable (delivery.js).
  // Las rutas de detalle/acciones de tickets (cliente y plataforma) y la moderación de reseñas se filtran por empresa
  // o requieren requirePlatformAdmin y también quedan incluidas en tenant-sweep.
  // Las rutas /platform/retention/... exigen requirePlatformAdmin, actúan sobre empresas de clientes a propósito,
  // excluyen la empresa interna y escriben en la bitácora.
  // Incluye las cuatro rutas autenticadas de revisión de reportes de pago del cliente.
  // NM2: GET/PUT /platform/companies/:id/modules exigen requirePlatformAdmin y el PUT queda auditado.
  // NM3: 11 rutas /projects/:id… exigen requireModule('projects') + permiso y filtran por company_id; aislamiento A/B en projects.test.js.
  // NM4: 10 rutas /apu/:id… y /apu/crews/:id exigen requireModule('apu') + permiso y filtran por company_id; aislamiento A/B en apu.test.js.
  // NM5: /projects/:id/lines-report y /projects/cost-center/:ccId/lines filtran por company_id; A/B en project-apu-lines.test.js.
  // NM6: 11 rutas /hospitality/orders/:id… y mesas/salones exigen requireModule + permiso 'hospitality' y filtran por company_id; A/B en hospitality.test.js.
  // NM6b: +GET /hospitality/orders/:id/preview (loadOrder filtra por company_id; A/B en hospitality.test.js).
  assert.equal(withId.length, 235, `Cambió el inventario de rutas con identificadores (${withId.length}); audítalas y actualiza la cobertura.`);
  assert.ok(ROUTE_EXEMPTIONS.size >= 8, 'Las rutas públicas sensibles tienen exención documentada arriba.');

  const a = await register('a');
  const b = await register('b');
  const cidA = a.user.company_id, cidB = b.user.company_id;
  const aContact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cidA).id;
  const bContact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cidB).id;
  const aItem = insert('items', { company_id: cidA, type: 'product', name: 'Privado A', reference: 'A-PRIVATE', price: 10 });
  const aCategory = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1', cidA).id;
  const aBank = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', cidA).id;
  const aTx = insert('bank_transactions', { company_id: cidA, account_id: aBank, date: '2025-01-01', description: 'Movimiento privado A', amount: 9, ref_type: 'manual', reconciled: 0 });
  const aDoc = insert('sales_docs', { company_id: cidA, doc_type: 'invoice', number: 'A-PRIVATE-DOC', contact_id: aContact, date: '2025-01-01', status: 'open', subtotal: 10, tax: 0, total: 10, paid: 0 });
  const receipt = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pZ8AAAAASUVORK5CYII=';
  const reportA = insert('customer_payment_reports', { company_id: cidA, doc_id: aDoc, contact_id: aContact, amount: 5, bank_name: 'Banco A', reference: 'REF-A', date: '2025-01-01', notes: 'Reporte A', receipt_img: receipt, status: 'pending' });
  const reportA2 = insert('customer_payment_reports', { company_id: cidA, doc_id: aDoc, contact_id: aContact, amount: 2, bank_name: 'Banco A', reference: 'REF-A2', date: '2025-01-01', status: 'pending' });
  const aPurchase = insert('purchase_docs', { company_id: cidA, doc_type: 'bill', number: 'A-PRIVATE-BILL', contact_id: get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1', cidA).id, date: '2025-01-01', status: 'open', subtotal: 10, tax: 0, total: 10, paid: 0 });
  const aEmp = insert('employees', { company_id: cidA, first_name: 'Juan', last_name: 'Privado A', identification_type: 'Cédula', identification: '40299999991', job_title: 'Ingeniero', hire_date: '2025-01-01', salary_monthly: 50000 });

  for (const url of [`/sales/invoice/${aDoc}`, `/purchases/bill/${aPurchase}`, `/items/${aItem}`, `/payroll/employees/${aEmp}`]) {
    const response = await request('GET', url, b.token);
    assert.ok([403, 404].includes(response.status), `${url}: ${response.status}`);
    assert.doesNotMatch(JSON.stringify(response.data), /Privado A|A-PRIVATE/);
  }
  const foreignReportRoutes = [
    ['GET', `/sales/invoice/${aDoc}/payment-reports`],
    ['GET', `/sales/invoice/${aDoc}/payment-reports/${reportA}/receipt`],
    ['POST', `/sales/invoice/${aDoc}/payment-reports/${reportA}/accept`],
    ['POST', `/sales/invoice/${aDoc}/payment-reports/${reportA}/reject`],
  ];
  for (const [method, url] of foreignReportRoutes) assert.equal((await request(method, url, b.token, {})).status, 404, `${method} ${url}`);
  const listedReports = await request('GET', `/sales/invoice/${aDoc}/payment-reports`, a.token);
  assert.equal(listedReports.status, 200);
  assert.equal(listedReports.data.length, 2);
  const listedWithReceipt = listedReports.data.find((report) => report.id === reportA);
  assert.equal(listedWithReceipt.has_receipt, 1);
  assert.equal('receipt_img' in listedWithReceipt, false);
  const servedReceipt = await request('GET', `/sales/invoice/${aDoc}/payment-reports/${reportA}/receipt`, a.token);
  assert.equal(servedReceipt.status, 200);
  assert.equal(servedReceipt.headers['Content-Type'], 'image/png');
  assert.equal(servedReceipt.headers['Cache-Control'], 'private, no-store');
  assert.equal(servedReceipt.headers['X-Content-Type-Options'], 'nosniff');
  const paidBefore = get('SELECT paid FROM sales_docs WHERE id=?', aDoc).paid;
  const paymentsBefore = get('SELECT COUNT(*) n FROM payments WHERE company_id=?', cidA).n;
  assert.equal((await request('POST', `/sales/invoice/${aDoc}/payment-reports/${reportA}/accept`, a.token, {})).status, 200);
  assert.equal((await request('POST', `/sales/invoice/${aDoc}/payment-reports/${reportA}/accept`, a.token, {})).status, 409);
  assert.equal((await request('POST', `/sales/invoice/${aDoc}/payment-reports/${reportA2}/reject`, a.token, {})).status, 200);
  assert.equal(get('SELECT paid FROM sales_docs WHERE id=?', aDoc).paid, paidBefore);
  assert.equal(get('SELECT COUNT(*) n FROM payments WHERE company_id=?', cidA).n, paymentsBefore);
  assert.equal(get('SELECT status FROM customer_payment_reports WHERE id=?', reportA).status, 'accepted');
  assert.equal(get("SELECT COUNT(*) n FROM doc_events WHERE company_id=? AND doc_id=? AND event='payment_report_accepted'", cidA, aDoc).n, 1);
  assert.equal(get("SELECT COUNT(*) n FROM audit_log WHERE company_id=? AND entity='customer_payment_report' AND entity_id=? AND action='accepted'", cidA, reportA).n, 1);
  const noSalesProfile = insert('role_profiles', { company_id: cidA, name: 'Sin ventas temporal', permissions: JSON.stringify({ sales: 'none' }) });
  const noSalesUser = insert('users', { company_id: cidA, name: 'Sin ventas', email: 'no-sales-tenant@test.local', password_hash: 'x', role: 'user', profile_id: noSalesProfile });
  const noSalesToken = 'tenant-no-sales-token';
  insert('sessions', { token: noSalesToken, token_hash: hashToken(noSalesToken), user_id: noSalesUser });
  assert.equal((await request('GET', `/sales/invoice/${aDoc}/payment-reports`, noSalesToken)).status, 403);
  const reconcile = await request('POST', `/bank-transactions/${aTx}/reconcile`, b.token, {});
  assert.ok([403, 404].includes(reconcile.status));
  assert.equal(get('SELECT reconciled FROM bank_transactions WHERE id=?', aTx).reconciled, 0);

  const foreignCategory = await request('POST', '/purchases/bill', b.token, { contact_id: get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1', cidB).id, lines: [{ category_id: aCategory, description: 'Intento', quantity: 1, price: 10 }] });
  assert.ok([400, 403].includes(foreignCategory.status));
  const foreignItem = await request('POST', '/sales/invoice', b.token, { contact_id: bContact, lines: [{ item_id: aItem, description: 'Intento', quantity: 1, price: 10 }] });
  assert.ok([400, 403].includes(foreignItem.status));

  // Los respaldos globales solo los ve el superadministrador; sin lista configurada se falla cerrado.
  const oldAdmins = process.env.PLATFORM_ADMIN_EMAILS;
  process.env.PLATFORM_ADMIN_EMAILS = 'platform@test.local';
  try {
    const backup = await request('GET', '/backups', b.token);
    assert.equal(backup.status, 403);
    process.env.PLATFORM_ADMIN_EMAILS = '';
    const devBackup = await request('GET', '/backups', b.token);
    assert.equal(devBackup.status, 403, 'sin lista de superadministradores nadie accede a los respaldos globales');
  } finally {
    if (oldAdmins === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = oldAdmins;
  }
});
