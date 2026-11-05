import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';

// Barrido dinámico entre empresas: con el token de la empresa B se llama CADA ruta que lleva
// identificadores (con ids reales de la empresa A) y se comprueba que (1) ninguna respuesta
// contiene datos de A, (2) los datos de A no cambian, (3) nada responde 5xx, y que (4) los
// POST/PUT con claves foráneas de A en el cuerpo no dejan filas de B apuntando a A.
// Las rutas se descubren interceptando app.use antes de cargar el servidor, así que una ruta
// nueva queda cubierta automáticamente.
const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-sweep-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const express = (await import('express')).default;
const mounts = [];
const originalUse = express.application.use;
express.application.use = function patchedUse(...args) {
  if (typeof args[0] === 'string') for (const fn of args.slice(1)) if (fn?.stack) mounts.push([args[0], fn]);
  return originalUse.apply(this, args);
};
const { app } = await import('../src/index.js');
const { all, get, insert } = await import('../src/db.js');

function request(method, url, token, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method, url, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) },
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {},
      setHeader(name, value) { this.headers[name] = value; }, getHeader(name) { return this.headers[name]; },
      removeHeader(name) { delete this.headers[name]; }, writeHead(status) { this.statusCode = status; }, write() {},
      end(chunk) { resolve({ status: this.statusCode, body: String(chunk || '') }); },
    });
    try { app.handle(req, res, (error) => resolve({ status: 500, body: String(error) })); } catch (error) { resolve({ status: 500, body: String(error) }); }
  });
}
const register = async (suffix, demo) => JSON.parse((await request('POST', '/api/auth/register', '', {
  name: 'Admin', email: `sweep-${suffix}@test.local`, password: 'secret12', company_name: `Empresa-${suffix}`, accept_terms: true, demo,
})).body);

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

const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
const hasCompany = (table) => all(`PRAGMA table_info(${table})`).some((c) => c.name === 'company_id');
const tenantTables = tables.filter((table) => hasCompany(table) && table !== 'audit_log_purge');
const snapshot = (cid) => tenantTables
  .map((t) => `${t}:${crypto.createHash('md5').update(JSON.stringify(all(`SELECT * FROM ${t} WHERE company_id=? ORDER BY 1`, cid))).digest('hex')}`)
  .join('|');
const DOC_TYPES = ['invoice', 'quote', 'order', 'delivery_note', 'credit_note', 'sales_debit_note', 'bill', 'minor_expense', 'debit_note', 'purchase_order', 'in', 'out'];
const SKIP = /^\/api\/(auth|health|public)|\/backups/;

test('barrido entre empresas: ids ajenos en rutas, sin fugas, sin escrituras cruzadas, sin 5xx', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const a = await register('a', true);
  const b = await register('b', false);
  const cidA = a.user.company_id, cidB = b.user.company_id;
  const aContact = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cidA).id;
  const aProvider = get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1', cidA).id;
  const aBank = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', cidA).id;
  insert('opening_balance_batches', { company_id: cidA, kind: 'receivable', cut_off_date: '2026-01-01',
    control_account_id: get("SELECT id FROM accounts WHERE company_id=? AND system_key='receivable'", cidA).id,
    counter_account_id: get("SELECT id FROM accounts WHERE company_id=? AND system_key='opening'", cidA).id, notes: 'MARCA-APERTURA-A' });
  insert('sales_docs', { company_id: cidA, doc_type: 'invoice', number: 'MARCA-FACT-A', contact_id: aContact, date: '2025-01-01', status: 'open', subtotal: 10, tax: 0, total: 10, paid: 0 });
  insert('purchase_docs', { company_id: cidA, doc_type: 'bill', number: 'MARCA-COMPRA-A', contact_id: aProvider, date: '2025-01-01', status: 'open', subtotal: 10, tax: 0, total: 10, paid: 0 });
  insert('bank_transactions', { company_id: cidA, account_id: aBank, date: '2025-01-01', description: 'MARCA-MOV-A', amount: 9, ref_type: 'manual', reconciled: 0 });

  // Valores textuales distintivos de A (nombres, números, correos) que B no tiene.
  const markers = new Set(), bValues = new Set();
  const distinctive = (v) => typeof v === 'string' && v.length >= 6 && /[A-ZÁÉÍÓÚÑ0-9@]/.test(v) && /[A-Za-zÁ-ú]{3}/.test(v) && !/^\d{4}-\d\d-\d\d/.test(v);
  for (const table of tenantTables) {
    for (const [cid, set] of [[cidA, markers], [cidB, bValues]]) for (const row of all(`SELECT * FROM ${table} WHERE company_id=?`, cid)) for (const v of Object.values(row)) if (distinctive(v)) set.add(v);
  }
  for (const v of bValues) markers.delete(v);
  assert.ok(markers.size >= 10, 'hay marcadores suficientes de la empresa A');
  const ids = [...new Set(tenantTables.flatMap((tb) => all(`SELECT rowid AS id FROM ${tb} WHERE company_id=?`, cidA).map((r) => r.id)))]
    .filter(Number.isInteger).slice(0, 60);

  const routes = discoverRoutes();
  const withParams = routes.filter(([, p]) => /:\w+/.test(p) && !SKIP.test(p));
  assert.ok(withParams.length >= 100, `se descubrieron las rutas con parámetros (${withParams.length})`);

  const before = snapshot(cidA);
  const leaks = [], serverErrors = [];
  const check = (method, url, response) => {
    if (response.status >= 500) serverErrors.push(`${method} ${url} ${response.status}`);
    if (response.status < 300) for (const m of markers) if (response.body.includes(m)) { leaks.push(`${method} ${url} contiene "${m.slice(0, 30)}"`); break; }
  };
  for (const [method, p] of withParams) {
    const params = [...p.matchAll(/:(\w+)/g)].map((m) => m[1]);
    const values = (name) => (/type|direction|kind/.test(name) ? DOC_TYPES : /file/.test(name) ? ['x.db'] : ids.slice(0, 12));
    const combos = params.reduce((acc, n) => acc.flatMap((c) => values(n).map((v) => ({ ...c, [n]: v }))), [{}]).slice(0, 40);
    for (const c of combos) {
      const url = p.replace(/:(\w+)/g, (_, n) => encodeURIComponent(c[n]));
      const body = ['POST', 'PUT', 'PATCH'].includes(method) ? { contact_id: aContact, account_id: aBank, lines: [], name: 'x', amount: 1 } : undefined;
      check(method, url, await request(method, url, b.token, body));
    }
  }
  for (const [method, p] of routes) {
    if (method !== 'GET' || /:/.test(p) || SKIP.test(p)) continue;
    for (const q of [`?contact_id=${aContact}`, `?account_id=${aBank}`, `?warehouse_id=${ids[0]}`, '']) check('GET', p + q, await request('GET', p + q, b.token));
  }
  assert.deepEqual(leaks, [], 'ninguna respuesta de B contiene datos de A');
  assert.deepEqual(serverErrors, [], 'ninguna ruta responde 5xx con ids ajenos');
  assert.equal(snapshot(cidA), before, 'los datos de A no cambian por peticiones de B');

  // Claves foráneas de A dentro del cuerpo de POST/PUT.
  const parentOf = {};
  for (const tb of tables) for (const f of all(`PRAGMA foreign_key_list(${tb})`)) parentOf[f.from] = f.table;
  const firstOfA = (col) => get(`SELECT rowid AS id FROM ${parentOf[col]} WHERE company_id=? ORDER BY rowid LIMIT 1`, cidA)?.id;
  const body = { name: 'sonda', code: 'S1', type: 'income', amount: 5, price: 5, quantity: 1, percentage: 1, date: '2026-01-01', description: 'sonda', allocations: [], tax_ids: [] };
  for (const col of Object.keys(parentOf).filter((c) => hasCompany(parentOf[c]))) { const v = firstOfA(col); if (v != null) body[col] = v; }
  body.lines = [{ description: 'x', quantity: 1, price: 5, item_id: firstOfA('item_id'), tax_id: firstOfA('tax_id'), category_id: firstOfA('category_id'), account_id: firstOfA('account_id') }];
  for (const [method, p] of routes) {
    if (!['POST', 'PUT', 'PATCH'].includes(method) || SKIP.test(p)) continue;
    const urls = /:\w+/.test(p) ? DOC_TYPES.map((tv) => p.replace(/:(type|direction)/g, tv).replace(/:\w+/g, '999999')) : [p];
    for (const url of new Set(urls)) await request(method, url, b.token, body);
  }
  const crossed = [];
  for (const tb of tenantTables) for (const f of all(`PRAGMA foreign_key_list(${tb})`)) {
    if (!hasCompany(f.table)) continue;
    const n = all(`SELECT c.rowid FROM ${tb} c JOIN ${f.table} p ON p.id=c.${f.from} WHERE c.company_id=? AND p.company_id=?`, cidB, cidA).length;
    if (n) crossed.push(`${tb}.${f.from} -> ${f.table}: ${n}`);
  }
  assert.deepEqual(crossed, [], 'ninguna fila de B apunta a datos de A');
});
