// NM9: cada archivo de node:test importa su propia base desechable.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
const dir = mkdtempSync(path.join(tmpdir(), 'nm9-qa-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.ALLOW_DEMO_REGISTER = '1';
const express = (await import('express')).default;
const mounts = [], originalUse = express.application.use;
express.application.use = function (...args) {
  if (typeof args[0] === 'string') for (const fn of args.slice(1)) if (fn?.stack) mounts.push([args[0], fn]);
  return originalUse.apply(this, args);
};
export const { app } = await import('../../src/index.js');
express.application.use = originalUse;
const { setPlatformMailTransportForTests } = await import('../../src/mailer.js');
setPlatformMailTransportForTests(async () => {});
export const { get, all, run, insert, tx, db } = await import('../../src/db.js');
export const cleanup = () => { db.close(); rmSync(dir, { recursive: true, force: true }); };
export function routes() {
  const found = [];
  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route) for (const method of Object.keys(layer.route.methods)) found.push({ method: method.toUpperCase(), url: prefix + layer.route.path });
      else if (layer.handle?.stack) walk(layer.handle.stack, prefix + (layer.path || ''));
    }
  };
  for (const [prefix, router] of mounts) if (/^\/api\/(projects|apu|hospitality|opening-balances)$/.test(prefix)) walk(router.stack, prefix.slice(4));
  return found;
}
export function request(method, url, body, token, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, httpVersion: '1.1', headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, socket: { remoteAddress: '127.0.0.1' } });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k,v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; },
      writeHead(code, h) { this.statusCode = code; Object.assign(this.headers, h || {}); return this; }, write(chunk) { this.body = (this.body || '') + chunk; return true; },
      end(chunk) { if (chunk) this.body = (this.body || '') + chunk; this.emit('finish'); let data; try { data = JSON.parse(this.body); } catch { data = this.body; } resolve({ status: this.statusCode, data }); } });
    app.handle(req, res, reject);
  });
}
export const ok = (r, label = '') => { assert.ok(r.status >= 200 && r.status < 300, `${label}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
let seq = 0;
export const key = () => ({ 'idempotency-key': `nm9-key-${String(++seq).padStart(12, '0')}` });
export const enable = cid => { for (const m of ['projects', 'apu', 'hospitality_restaurant', 'hospitality_bar']) run('INSERT OR REPLACE INTO company_modules(company_id,module_key,enabled) VALUES(?,?,1)', cid, m); };
export async function company() {
  const a = ok(await request('POST', '/auth/register', { name: 'QA Admin', email: `qa${++seq}@nm9.test`, password: 'Strong-pass-22', company_name: 'NM9 aislada', accept_terms: true, demo: true }));
  const cid = a.user.company_id, token = a.token;
  enable(cid);
  const bank = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
  const wh = get('SELECT id FROM warehouses WHERE company_id=?', cid).id;
  const client = insert('contacts', { company_id: cid, name: 'QA cliente', is_client: 1 });
  const provider = insert('contacts', { company_id: cid, name: 'QA proveedor', is_client: 0, is_provider: 1 });
  const call = (m,u,b,h) => request(m,u,b,token,h);
  return { ...a, cid, bank, wh, client, provider, call };
}
export const openingLine = (contact_id, extra = {}) => ({ contact_id, source_doc_type: 'factura', source_reference: `QA-${++seq}`, source_date: '2026-01-01', due_date: '2026-02-01', original_amount: 100, balance: 100, ...extra });
export async function draft(a, lines = [openingLine(a.client)], kind = 'receivable') {
  const b = ok(await a.call('POST', '/opening-balances/batches', { kind, cut_off_date: '2026-02-01' }));
  ok(await a.call('PUT', `/opening-balances/batches/${b.id}/lines`, { lines }));
  return b.id;
}
export const confirm = (a,id,h=key()) => a.call('POST', `/opening-balances/batches/${id}/confirm`, {}, h);
export async function hospitality(a) {
  const tpl = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B02'", a.cid).id;
  const reg = ok(await a.call('POST', '/pos/registers', { name: 'QA caja', warehouse_id: a.wh, cash_account_id: a.bank, template_id: tpl }));
  const shift = ok(await a.call('POST', '/pos/shifts', { register_id: reg.id, opening_amount: 0 }));
  const item = ok(await a.call('POST', '/items', { name: 'QA bebida', type: 'product', price: 100, cost: 20, unit: 'ud', allow_negative: 0 }));
  ok(await a.call('POST', '/purchases/bill', { contact_id: a.provider, warehouse_id: a.wh, lines: [{ item_id: item.id, quantity: 100, price: 20 }] }));
  const area = ok(await a.call('POST', '/hospitality/areas', { name: 'QA salón' }));
  const table = ok(await a.call('POST', '/hospitality/tables', { area_id: area.id, name: 'QA mesa' }));
  const open = async (extra = {}) => ok(await a.call('POST', '/hospitality/orders', { kind: 'bar', tab_name: `QA cuenta ${++seq}`, shift_id: shift.id, ...extra }));
  const line = async (id, extra = {}) => ok(await a.call('POST', `/hospitality/orders/${id}/lines`, { item_id: item.id, quantity: 1, ...extra }));
  const pay = async (id, h = key(), line_ids) => {
    const p = ok(await a.call('GET', `/hospitality/orders/${id}/preview${line_ids ? `?line_ids=${line_ids.join(',')}` : ''}`));
    return a.call('POST', `/hospitality/orders/${id}/pay`, { ...(line_ids ? { line_ids } : {}), payments: [{ method: 'cash', amount: p.total }] }, h);
  };
  return { shift, item, area, table, open, line, pay };
}
export async function project(a, count = 2, apu_version_id) {
  const p = ok(await a.call('POST', '/projects', { code: `QA-P-${++seq}`, name: 'QA proyecto' }));
  const vid = get('SELECT id FROM project_budget_versions WHERE project_id=?', p.id).id;
  const v = ok(await a.call('PUT', `/projects/${p.id}/versions/${vid}`, { chapters: [{ code: '01', name: 'QA capítulo', lines: Array.from({ length: count }, (_, i) => ({ code: `L${i}`, description: `Partida ${i}`, unit: 'ud', quantity: 1, unit_cost: 10, unit_price: 20, ...(apu_version_id ? { apu_version_id } : {}) })) }] }));
  ok(await a.call('POST', `/projects/${p.id}/versions/${vid}/approve`, {}));
  ok(await a.call('PUT', `/projects/${p.id}`, { status: 'active' }));
  return { ...p, vid, lines: v.chapters[0].lines };
}
export async function apu(a) {
  const p = ok(await a.call('POST', '/apu', { code: `QA-A-${++seq}`, name: 'QA APU', unit: 'ud', resources: [{ type: 'material', description: 'QA recurso', unit: 'ud', quantity: 1, unit_cost: 10 }] }));
  const vid = get('SELECT id FROM apu_versions WHERE analysis_id=?', p.id).id;
  ok(await a.call('POST', `/apu/${p.id}/versions/${vid}/approve`, {}));
  return { ...p, vid };
}
