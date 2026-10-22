import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-returns-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const base = '/api';
let token, cid;
async function request(url, method='GET', body, auth=token) {
  return await new Promise((resolve,reject)=>{
    const bytes=body?Buffer.from(JSON.stringify(body)):Buffer.alloc(0);const req=Readable.from(bytes.length?[bytes]:[]);Object.assign(req,{method,url:base+url,headers:{'content-type':'application/json','content-length':String(bytes.length),...(auth?{authorization:`Bearer ${auth}`}:{})},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});
    const res=Object.create(app.response);Object.assign(res,{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},getHeader(k){return this.headers[k];},removeHeader(k){delete this.headers[k];},writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{});},write(){},end(chunk){try{resolve({status:this.statusCode,data:JSON.parse(String(chunk||'{}'))});}catch(e){reject(e);}}});
    app.handle(req,res,(e)=>e&&reject(e));
  });
}

async function newInvoice(contactId, lines, payAccount) {
  const x = await request('/sales/invoice', 'POST', { contact_id: contactId, template_id: get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND prefix='B02'", cid).id, date: '2026-10-10', due_date: '2026-11-10', lines, payment_method: 'credit' });
  assert.equal(x.status, 201, JSON.stringify(x.data));
  if (payAccount) {
    const p = await request('/payments/in', 'POST', { contact_id: contactId, account_id: payAccount, date: '2026-10-10', method: 'cash', allocations: [{ doc_id: x.data.id, amount: x.data.total }] });
    assert.equal(p.status, 201, JSON.stringify(p.data));
  }
  return (await request(`/sales/invoice/${x.data.id}`)).data;
}
const stock = (itemId) => get('SELECT quantity FROM items WHERE id=?', itemId).quantity;

test('devoluciones: reembolso, crédito a favor, factura pendiente, límites y aislamiento', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let x = await request('/auth/register', 'POST', { name: 'Admin', email: 'ret@test.local', password: 'Strong-secret-123', company_name: 'Ret test', accept_terms: true, demo: true });
  assert.equal(x.status, 201, JSON.stringify(x.data)); token = x.data.token; cid = x.data.user.company_id;
  const cash = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
  const client = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 AND name<>? ORDER BY id LIMIT 1', cid, 'Consumidor final').id;
  const item = get("SELECT * FROM items WHERE company_id=? AND reference='MOU-01'", cid);
  run('UPDATE items SET allow_negative=0 WHERE id=?', item.id);
  const line = { item_id: item.id, quantity: 4, price: item.price, tax_id: item.tax_id };

  // 1) Factura PAGADA: devuelve 1 de 4 con REEMBOLSO
  const inv = await newInvoice(client, [line], cash);
  assert.equal(inv.status, 'closed');
  const stock0 = stock(item.id);
  const info = await request(`/returns/invoice/${inv.id}`);
  assert.equal(info.status, 200); assert.equal(info.data.lines[0].available, 4); assert.equal(info.data.invoice.pending, 0);
  const cashBefore = get('SELECT COALESCE(SUM(amount),0) v FROM bank_transactions WHERE account_id=?', cash).v;
  x = await request(`/returns/invoice/${inv.id}`, 'POST', { lines: [{ line_id: info.data.lines[0].line_id, quantity: 1 }], resolution: 'refund', account_id: cash, method: 'cash', reason: 'Defectuoso' });
  assert.equal(x.status, 201, JSON.stringify(x.data));
  assert.equal(x.data.resolution, 'refund'); assert.ok(x.data.refund_payment_id); assert.equal(x.data.advance_payment_id, null);
  assert.equal(stock(item.id), stock0 + 1, 'la devolución repone el inventario');
  const cashAfter = get('SELECT COALESCE(SUM(amount),0) v FROM bank_transactions WHERE account_id=?', cash).v;
  assert.ok(Math.abs((cashBefore - cashAfter) - x.data.total) < 0.01, 'sale de caja el monto devuelto');
  const after = (await request(`/sales/invoice/${inv.id}`)).data;
  assert.ok(Math.abs(after.paid - (inv.total)) < 0.01 && after.status === 'closed', 'la factura queda saldada, sin sobrepago');
  assert.equal(get("SELECT COUNT(*) n FROM sales_docs WHERE related_id=? AND doc_type='credit_note'", inv.id).n, 1);
  // La factura informa lo devuelto (para mostrar «Devolución parcial» / «Devuelta»)
  assert.ok(Math.abs(after.credit_total - x.data.total) < 0.01);
  const listed = (await request('/sales/invoice')).data.find((r) => r.id === inv.id);
  assert.ok(Math.abs(listed.credit_total - x.data.total) < 0.01 && listed.credit_total < listed.total);
  assert.ok(!(await request('/sales/invoice?status=returned')).data.some((d) => d.id === inv.id), 'la devolución parcial no entra al filtro de devueltas');
  // Asientos balanceados
  for (const e of all('SELECT id FROM journal_entries WHERE company_id=?', cid)) { const z = get('SELECT SUM(debit) dr, SUM(credit) cr FROM journal_lines WHERE entry_id=?', e.id); assert.ok(Math.abs(z.dr - z.cr) < 0.01); }

  // 2) Límite: no se puede devolver más de lo vendido (3 restantes)
  x = await request(`/returns/invoice/${inv.id}`, 'POST', { lines: [{ line_id: info.data.lines[0].line_id, quantity: 4 }], resolution: 'refund', account_id: cash });
  assert.equal(x.status, 400); assert.match(x.data.error, /supera lo vendido/);

  // 3) CRÉDITO A FAVOR: queda un anticipo del cliente aplicable a otra factura; no sale dinero neto
  const cashBefore2 = get('SELECT COALESCE(SUM(amount),0) v FROM bank_transactions WHERE account_id=?', cash).v;
  x = await request(`/returns/invoice/${inv.id}`, 'POST', { lines: [{ line_id: info.data.lines[0].line_id, quantity: 2 }], resolution: 'credit', account_id: cash, method: 'cash' });
  assert.equal(x.status, 201, JSON.stringify(x.data));
  assert.equal(x.data.resolution, 'credit'); assert.ok(x.data.advance_payment_id);
  const cashAfter2 = get('SELECT COALESCE(SUM(amount),0) v FROM bank_transactions WHERE account_id=?', cash).v;
  assert.ok(Math.abs(cashBefore2 - cashAfter2) < 0.01, 'el crédito a favor no mueve dinero neto');
  const adv = await request('/advances/in');
  assert.ok(adv.data.some((a) => a.id === x.data.advance_payment_id && Math.abs(a.amount - x.data.excess) < 0.01), 'el anticipo aparece como crédito disponible');
  assert.equal(stock(item.id), stock0 + 3);
  // Se aplica a otra factura
  const inv2 = await newInvoice(client, [{ ...line, quantity: 2 }], null);
  const apply = await request(`/advances/in/${x.data.advance_payment_id}/apply`, 'POST', { allocations: [{ doc_id: inv2.id, amount: x.data.excess }] });
  assert.ok([200, 201].includes(apply.status), JSON.stringify(apply.data));

  // 4) Factura PENDIENTE (sin pagar): la nota descuenta la deuda, no hay reembolso
  const inv3 = await newInvoice(client, [line], null);
  const i3 = await request(`/returns/invoice/${inv3.id}`);
  x = await request(`/returns/invoice/${inv3.id}`, 'POST', { lines: [{ line_id: i3.data.lines[0].line_id, quantity: 1 }] });
  assert.equal(x.status, 201, JSON.stringify(x.data));
  assert.equal(x.data.resolution, 'none'); assert.equal(x.data.refund_payment_id, null);
  const a3 = (await request(`/sales/invoice/${inv3.id}`)).data;
  assert.ok(Math.abs((a3.total - a3.paid) - (inv3.total - x.data.total)) < 0.01, 'el saldo pendiente baja por la nota');

  // 5) Reembolso sin caja/cuenta se rechaza; factura inexistente o de otra empresa → 404
  const inv4 = await newInvoice(client, [line], cash);
  const i4 = await request(`/returns/invoice/${inv4.id}`);
  assert.equal((await request(`/returns/invoice/${inv4.id}`, 'POST', { lines: [{ line_id: i4.data.lines[0].line_id, quantity: 1 }], resolution: 'refund' })).status, 400);
  const other = await request('/auth/register', 'POST', { name: 'B', email: 'ret2@test.local', password: 'Strong-secret-123', company_name: 'Ret B', accept_terms: true, demo: true });
  assert.equal((await request(`/returns/invoice/${inv4.id}`, 'GET', undefined, other.data.token)).status, 404);
  assert.equal((await request(`/returns/invoice/${inv4.id}`, 'POST', { lines: [{ line_id: i4.data.lines[0].line_id, quantity: 1 }], resolution: 'refund', account_id: cash }, other.data.token)).status, 404);
  assert.equal((await request('/returns/invoice/999999')).status, 404);

  // La factura pagada completamente devuelta solo aparece en el filtro derivado.
  const closedBefore = (await request('/sales/invoice/summary?status=closed')).data.closed_count;
  x = await request(`/returns/invoice/${inv.id}`, 'POST', { lines: [{ line_id: info.data.lines[0].line_id, quantity: 1 }], resolution: 'refund', account_id: cash, method: 'cash' });
  assert.equal(x.status, 201, JSON.stringify(x.data));
  const returned = (await request('/sales/invoice?status=returned')).data;
  assert.ok(returned.some((d) => d.id === inv.id && Math.abs(d.credit_total - d.total) < 0.01));
  assert.ok(!(await request('/sales/invoice?status=closed')).data.some((d) => d.id === inv.id));
  assert.equal((await request('/sales/invoice/summary?status=closed')).data.closed_count, closedBefore - 1);
  assert.equal((await request('/sales/invoice?contact_id=' + client)).data.find((d) => d.id === inv.id).credit_total, inv.total);
  assert.equal((await request('/sales/invoice?status=returned', 'GET', undefined, other.data.token)).data.some((d) => d.id === inv.id), false);
});
