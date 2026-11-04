import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-audit-snapshot-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { app } = await import('../src/index.js');
const { all, get, run, tx } = await import('../src/db.js');
const { canonical, redact, verifyAuditChain } = await import('../src/audit-log.js');
const { boundedAuditPayload, ledgerSnapshotSummary } = await import('../src/audit-snapshot.js');

let ipSeq = 0;
function request(url, method = 'GET', body, token) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: `10.66.0.${++ipSeq % 250}` }, httpVersion: '1.1' });
    const res = Object.create(app.response); const chunks = [];
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s) { this.statusCode = s; }, write(c) { chunks.push(Buffer.from(c)); return true; },
      end(c) { if (c) chunks.push(Buffer.from(c)); const text = Buffer.concat(chunks).toString(); let data; try { data = JSON.parse(text); } catch { data = text; } resolve({ status: this.statusCode, data }); } });
    app.handle(req, res, (e) => e && reject(e));
  });
}
async function ok(promise, label) { const r = await promise; assert.ok(r.status < 300, `${label}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; }
const lastAudit = (cid, entity, entityId, action) => get('SELECT * FROM audit_log WHERE company_id=? AND entity=? AND entity_id IS ? AND action=? ORDER BY id DESC LIMIT 1', cid, entity, entityId, action);
const bytes = (value) => Buffer.byteLength(canonical(redact(value)), 'utf8');
// Filas reales tal como las devuelve SQLite, comparables con las de la bitácora.
const entriesOf = (cid, refType, refId) => all('SELECT * FROM journal_entries WHERE company_id=? AND ref_type=? AND ref_id IS ? ORDER BY id', cid, refType, refId)
  .map((e) => ({ ...e, journal_lines: all('SELECT * FROM journal_lines WHERE entry_id=? ORDER BY id', e.id) }));
const movementsOf = (cid, refType, refId) => all('SELECT * FROM inventory_movements WHERE company_id=? AND ref_type=? AND ref_id=? ORDER BY id', cid, refType, refId);
const banksOf = (cid, refType, refId) => all('SELECT * FROM bank_transactions WHERE company_id=? AND ref_type=? AND ref_id=? ORDER BY id', cid, refType, refId);
const plain = (v) => JSON.parse(JSON.stringify(v));

let seq = 0;
async function company() {
  const n = ++seq;
  const reg = await ok(request('/auth/register', 'POST', { name: 'Auditoría', email: `snap-${n}@example.invalid`, password: 'Strong-secret-123', company_name: `Rastro ${n}`, accept_terms: true }), 'registro');
  const T = reg.token, cid = reg.user.company_id;
  const client = (await ok(request('/contacts', 'POST', { name: 'Cliente', is_client: 1 }, T), 'cliente')).id;
  const provider = (await ok(request('/contacts', 'POST', { name: 'Proveedor', is_provider: 1 }, T), 'proveedor')).id;
  const item = (await ok(request('/items', 'POST', { name: 'Producto', type: 'product', price: 100, cost: 40, track_inventory: 1 }, T), 'producto')).id;
  await ok(request(`/items/${item}/initial-stock`, 'POST', { quantity: 100, unit_cost: 40 }, T), 'stock');
  const bank = get('SELECT id FROM bank_accounts WHERE company_id=? ORDER BY id LIMIT 1', cid).id;
  return { T, cid, client, provider, item, bank };
}

test.after(() => rmSync(dir, { recursive: true, force: true }));

test('anular venta guarda líneas, movimientos y asiento reales (#1)', async () => {
  const c = await company();
  const inv = await ok(request('/sales/invoice', 'POST', { contact_id: c.client, lines: [{ item_id: c.item, description: 'Venta', quantity: 3, price: 100 }] }, c.T), 'factura');
  const realEntries = entriesOf(c.cid, 'sales', inv.id), realMoves = movementsOf(c.cid, 'sale', inv.id), realLines = all('SELECT * FROM sales_doc_lines WHERE doc_id=? ORDER BY id', inv.id);
  assert.equal(realMoves.length, 1); assert.ok(realEntries[0].journal_lines.length >= 2);
  await ok(request(`/sales/invoice/${inv.id}/void`, 'POST', { reason: 'Prueba' }, c.T), 'anular');
  assert.equal(movementsOf(c.cid, 'sale', inv.id).length, 0, 'el comportamiento no cambia: los movimientos se siguen borrando');
  const before = JSON.parse(lastAudit(c.cid, 'sales_doc', inv.id, 'voided').before_json);
  assert.deepEqual(before.derived.journal_entries, plain(realEntries));
  assert.deepEqual(before.derived.inventory_movements, plain(realMoves));
  assert.deepEqual(before.lines, plain(realLines));
  assert.equal(before.status, 'open');
});

test('editar venta: before = lo anterior, after = lo que queda en la base (#2)', async () => {
  const c = await company();
  const inv = await ok(request('/sales/invoice', 'POST', { contact_id: c.client, lines: [{ item_id: c.item, description: 'A', quantity: 1, price: 100 }] }, c.T), 'factura');
  const oldEntries = entriesOf(c.cid, 'sales', inv.id), oldMoves = movementsOf(c.cid, 'sale', inv.id);
  await ok(request(`/sales/invoice/${inv.id}`, 'PUT', { contact_id: c.client, lines: [{ item_id: c.item, description: 'B', quantity: 4, price: 90 }] }, c.T), 'editar');
  const row = lastAudit(c.cid, 'sales_doc', inv.id, 'updated');
  const before = JSON.parse(row.before_json), after = JSON.parse(row.after_json);
  assert.deepEqual(before.derived.journal_entries, plain(oldEntries));
  assert.deepEqual(before.derived.inventory_movements, plain(oldMoves));
  assert.deepEqual(after.derived.journal_entries, plain(entriesOf(c.cid, 'sales', inv.id)));
  assert.deepEqual(after.derived.inventory_movements, plain(movementsOf(c.cid, 'sale', inv.id)));
  assert.deepEqual(after.lines, plain(all('SELECT * FROM sales_doc_lines WHERE doc_id=? ORDER BY id', inv.id)));
});

test('anular compra, pago y cobro guardan asientos y movimientos bancarios (#4, #6, #7)', async () => {
  const c = await company();
  const bill = await ok(request('/purchases/bill', 'POST', { contact_id: c.provider, ncf: 'B0100000901', lines: [{ item_id: c.item, quantity: 2, price: 45 }] }, c.T), 'compra');
  const billEntries = entriesOf(c.cid, 'purchase', bill.id), billMoves = movementsOf(c.cid, 'purchase', bill.id);
  await ok(request(`/purchases/bill/${bill.id}/void`, 'POST', {}, c.T), 'anular compra');
  const vb = JSON.parse(lastAudit(c.cid, 'purchase_doc', bill.id, 'voided').before_json);
  assert.deepEqual(vb.derived.journal_entries, plain(billEntries));
  assert.deepEqual(vb.derived.inventory_movements, plain(billMoves));

  const inv = await ok(request('/sales/invoice', 'POST', { contact_id: c.client, lines: [{ description: 'Servicio', quantity: 1, price: 300 }] }, c.T), 'factura');
  const pay = await ok(request('/payments/in', 'POST', { account_id: c.bank, contact_id: c.client, allocations: [{ doc_id: inv.id, amount: 120 }] }, c.T), 'cobro');
  const payEntries = entriesOf(c.cid, 'payment', pay.id), payBanks = banksOf(c.cid, 'payment_in', pay.id), allocations = all('SELECT * FROM payment_allocations WHERE payment_id=? ORDER BY id', pay.id);
  assert.equal(payBanks.length, 1);
  await ok(request(`/payments/in/${pay.id}/void`, 'POST', {}, c.T), 'anular cobro');
  const vp = JSON.parse(lastAudit(c.cid, 'payment', pay.id, 'voided').before_json);
  assert.deepEqual(vp.derived.journal_entries, plain(payEntries));
  assert.deepEqual(vp.derived.bank_transactions, plain(payBanks));
  assert.deepEqual(vp.payment_allocations, plain(allocations));
  assert.equal(banksOf(c.cid, 'payment_in', pay.id).length, 0);
});

test('deshacer anticipo, borrar movimiento bancario y asiento manual (#8, #9, #10)', async () => {
  const c = await company();
  const adv = await ok(request('/payments/in', 'POST', { advance: true, account_id: c.bank, contact_id: c.client, amount: 80 }, c.T), 'anticipo');
  const inv = await ok(request('/sales/invoice', 'POST', { contact_id: c.client, lines: [{ description: 'S', quantity: 1, price: 200 }] }, c.T), 'factura');
  await ok(request(`/advances/in/${adv.id}/apply`, 'POST', { allocations: [{ doc_id: inv.id, amount: 50 }] }, c.T), 'aplicar');
  const app1 = get('SELECT * FROM advance_applications WHERE payment_id=? ORDER BY id DESC LIMIT 1', adv.id);
  const appEntries = entriesOf(c.cid, 'advance_application', app1.id);
  await ok(request(`/advances/applications/${app1.id}`, 'DELETE', undefined, c.T), 'deshacer');
  const ua = JSON.parse(lastAudit(c.cid, 'advance_application', app1.id, 'unapplied').before_json);
  assert.equal(ua.amount, app1.amount); assert.deepEqual(ua.derived.journal_entries, plain(appEntries));

  await ok(request('/bank-transactions', 'POST', { account_id: c.bank, date: '2026-11-03', amount: 12.5, description: 'Manual' }, c.T), 'movimiento');
  const bt = get("SELECT * FROM bank_transactions WHERE company_id=? AND ref_type='manual' ORDER BY id DESC LIMIT 1", c.cid);
  const btEntries = entriesOf(c.cid, 'bank_tx', bt.id);
  await ok(request(`/bank-transactions/${bt.id}`, 'DELETE', undefined, c.T), 'borrar movimiento');
  const db = JSON.parse(lastAudit(c.cid, 'bank_transaction', bt.id, 'deleted').before_json);
  assert.deepEqual(db.bank_transactions, plain([bt])); assert.deepEqual(db.derived.journal_entries, plain(btEntries));

  const acc = all('SELECT id FROM accounts WHERE company_id=? AND is_group=0 ORDER BY id LIMIT 2', c.cid).map((r) => r.id);
  const je = await ok(request('/accounting/entries', 'POST', { date: '2026-11-03', description: 'Manual', lines: [{ account_id: acc[0], debit: 33 }, { account_id: acc[1], credit: 33 }] }, c.T), 'asiento');
  const real = { ...get('SELECT * FROM journal_entries WHERE id=?', je.id), journal_lines: all('SELECT * FROM journal_lines WHERE entry_id=? ORDER BY id', je.id) };
  await ok(request(`/accounting/entries/${je.id}`, 'DELETE', undefined, c.T), 'borrar asiento');
  assert.deepEqual(JSON.parse(lastAudit(c.cid, 'journal_entry', je.id, 'deleted').before_json), plain(real));
});

test('anular traslado y borrar cuenta bancaria guardan sus filas derivadas (#12, #13)', async () => {
  const c = await company();
  const wh1 = get('SELECT id FROM warehouses WHERE company_id=? ORDER BY id LIMIT 1', c.cid).id;
  const wh2 = (await ok(request('/warehouses', 'POST', { name: 'Destino' }, c.T), 'almacén')).id;
  const tr = await ok(request('/inventory-transfers', 'POST', { from_warehouse_id: wh1, to_warehouse_id: wh2, lines: [{ item_id: c.item, quantity: 3 }] }, c.T), 'traslado');
  await ok(request(`/inventory-transfers/${tr.id}/receive`, 'POST', {}, c.T), 'recibir');
  const moves = movementsOf(c.cid, 'transfer', tr.id);
  assert.ok(moves.length >= 2);
  await ok(request(`/inventory-transfers/${tr.id}/void`, 'POST', {}, c.T), 'anular traslado');
  assert.deepEqual(JSON.parse(lastAudit(c.cid, 'warehouse_transfer', tr.id, 'voided').before_json).derived.inventory_movements, plain(moves));

  const ba = await ok(request('/bank-accounts', 'POST', { name: 'Caja chica', type: 'cash', initial_balance: 500, initial_date: '2026-11-01' }, c.T), 'cuenta');
  const opening = entriesOf(c.cid, 'bank_opening', ba.id);
  assert.ok(opening.length >= 1);
  await ok(request(`/bank-accounts/${ba.id}`, 'DELETE', undefined, c.T), 'borrar cuenta');
  const bb = JSON.parse(lastAudit(c.cid, 'bank_account', ba.id, 'deleted').before_json);
  assert.equal(bb.name, 'Caja chica'); assert.deepEqual(bb.derived.journal_entries, plain(opening));
});

test('reconstruir mayor guarda un resumen sin filas completas; el alta de empresa no lo registra (#11)', async () => {
  const c = await company();
  assert.equal(get("SELECT COUNT(*) n FROM audit_log WHERE company_id=? AND action='ledger_rebuilt'", c.cid).n, 0, 'ensureLedger no audita');
  await ok(request('/sales/invoice', 'POST', { contact_id: c.client, lines: [{ item_id: c.item, description: 'V', quantity: 1, price: 100 }] }, c.T), 'factura');
  const expected = ledgerSnapshotSummary(c.cid);
  await ok(request('/accounting/rebuild', 'POST', {}, c.T), 'reconstruir');
  const row = lastAudit(c.cid, 'ledger', null, 'ledger_rebuilt');
  const before = JSON.parse(row.before_json), after = JSON.parse(row.after_json);
  assert.deepEqual(before, plain(expected));
  assert.equal(after.counts.journal_entries, expected.counts.journal_entries);
  assert.deepEqual(after.totals_by_account, before.totals_by_account, 'el mayor reconstruido cuadra con el anterior');
  assert.ok(!row.before_json.includes('journal_lines":['), 'no guarda filas completas');
});

test('período cerrado: mismo error y nada nuevo en la bitácora', async () => {
  const c = await company();
  const inv = await ok(request('/sales/invoice', 'POST', { contact_id: c.client, date: '2026-09-10', lines: [{ description: 'S', quantity: 1, price: 100 }] }, c.T), 'factura');
  run("INSERT INTO closing_periods(company_id,year,month,status) VALUES(?,2026,9,'closed')", c.cid);
  const count = () => get('SELECT COUNT(*) n FROM audit_log WHERE company_id=?', c.cid).n;
  const n0 = count();
  const r1 = await request(`/sales/invoice/${inv.id}/void`, 'POST', {}, c.T);
  const r2 = await request(`/sales/invoice/${inv.id}`, 'PUT', { contact_id: c.client, date: '2026-09-10', lines: [{ description: 'S', quantity: 2, price: 100 }] }, c.T);
  for (const r of [r1, r2]) { assert.equal(r.status, 400); assert.match(r.data.error, /septiembre 2026 se encuentra cerrado/); }
  assert.equal(count(), n0);
});

test('tamaño: notas largas, documento grande y último recurso nunca superan 30 KiB', async () => {
  const c = await company();
  const longNotes = 'x'.repeat(40000);
  const inv = await ok(request('/sales/invoice', 'POST', { contact_id: c.client, notes: longNotes, lines: [{ item_id: c.item, description: 'V', quantity: 1, price: 100 }] }, c.T), 'factura');
  await ok(request(`/sales/invoice/${inv.id}/void`, 'POST', {}, c.T), 'anular');
  const row = lastAudit(c.cid, 'sales_doc', inv.id, 'voided');
  assert.ok(!row.before_json.includes('_truncated'), 'nunca el truncado ciego de audit-log');
  const before = JSON.parse(row.before_json);
  assert.equal(before.notes.truncated_text, true); assert.equal(before.notes.length, 40000);
  assert.equal(before.notes.sha256, createHash('sha256').update(canonical(longNotes)).digest('hex'));
  assert.ok(before.derived.journal_entries.length >= 1, 'con las notas resumidas, la instantánea completa cabe');

  const lines = Array.from({ length: 400 }, (_, i) => ({ account_id: 1 + (i % 3), debit: i % 2 ? 0 : 10.5, credit: i % 2 ? 10.5 : 0, description: `línea ${i} "comillas" ñ` }));
  const heavy = boundedAuditPayload({ id: 9, number: 'B0100000009', total: 1, lines });
  assert.equal(heavy.number, 'B0100000009', 'la cabecera se conserva');
  assert.equal(heavy.lines.truncated, true); assert.equal(heavy.lines.counts.lines, 400);
  assert.deepEqual(heavy.lines.totals_by_account.map((r) => r.account_id), [1, 2, 3]);
  assert.equal(heavy.lines.totals_by_account.reduce((s, r) => s + r.debit, 0), 200 * 10.5);
  assert.equal(heavy.lines.sha256, createHash('sha256').update(canonical(redact(lines))).digest('hex'));

  const monster = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, 'y'.repeat(1000)]));
  const minimal = boundedAuditPayload({ id: 7, number: 'B01', ...monster });
  assert.equal(minimal.minimal, true); assert.deepEqual(minimal.header, { id: 7, number: 'B01' });
  for (const value of [before, heavy, minimal, boundedAuditPayload({ id: 1 })]) assert.ok(bytes(value) <= 30720);
  tx(() => {}); // sin efectos: confirma que no quedó una transacción abierta
});

test('la cadena de hashes sigue válida tras todos los registros', () => {
  const result = verifyAuditChain();
  assert.equal(result.ok, true, JSON.stringify(result.broken));
  assert.ok(result.rows > 20);
});
