import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-fiscal-buyer-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert, run } = await import('../src/db.js');
const { runDue } = await import('../src/routes/recurring.js');
const { today } = await import('../src/lib.js');
const { FISCAL_BUYER_PREFIXES, assertFiscalBuyer } = await import('../src/dgii.js');
const base = '/api';
let token;
async function request(url, method='GET', body, auth=token, extraHeaders={}) {
  return await new Promise((resolve,reject)=>{
    const bytes=body?Buffer.from(JSON.stringify(body)):Buffer.alloc(0);const req=Readable.from(bytes.length?[bytes]:[]);Object.assign(req,{method,url:base+url,headers:{'content-type':'application/json','content-length':String(bytes.length),...(auth?{authorization:`Bearer ${auth}`}:{}) ,...extraHeaders},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});
    const res=Object.create(app.response);Object.assign(res,{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},getHeader(k){return this.headers[k];},removeHeader(k){delete this.headers[k];},writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{});},write(){},end(chunk){this.emit('finish');try{resolve({status:this.statusCode,data:JSON.parse(String(chunk||'{}')),headers:this.headers});}catch(e){reject(e);}}});
    app.handle(req,res,(e)=>e&&reject(e));
  });
}

test('comprador fiscal: matriz, borradores, edición, POS y recurrencia sin consumir números al rechazar', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await request('/auth/register', 'POST', { name: 'Admin', email: 'fiscal@test.local', password: 'Strong-secret-123', company_name: 'Fiscal', accept_terms: true, demo: true });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  token = registered.data.token;
  const cid = registered.data.user.company_id;
  const userId = registered.data.user.id;
  const cases = [
    ['sin identificación', 'RNC', '', false],
    ['RNC válido', 'RNC', '131000002', true],
    ['cédula válida', 'Cédula', '00113954093', true],
    ['RNC inválido', 'RNC', '123456789', false],
    ['pasaporte', 'Pasaporte', 'AB123456', false],
  ].map(([name, id_type, identification, valid]) => ({ name, valid, id: insert('contacts', { company_id: cid, name, id_type, identification, is_client: 1 }) }));
  const templates = {};
  for (const prefix of [...FISCAL_BUYER_PREFIXES, 'B02', 'E32']) {
    const tpl = get("SELECT * FROM number_templates WHERE company_id=? AND prefix=? AND doc_type='invoice'", cid, prefix);
    assert.ok(tpl, prefix);
    run('UPDATE number_templates SET active=1 WHERE id=?', tpl.id);
    templates[prefix] = tpl;
  }
  const lines = [{ description: 'Servicio fiscal', quantity: 1, price: 100, tax_ids: [] }];
  const body = (prefix, contactId, extra = {}) => ({ contact_id: contactId, template_id: templates[prefix].id, lines, date: today(), ...extra });
  const sequence = (prefix) => get('SELECT next_number FROM number_templates WHERE id=?', templates[prefix].id).next_number;
  async function accepted(prefix, contactId) {
    const next = sequence(prefix);
    const result = await request('/sales/invoice', 'POST', body(prefix, contactId));
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.equal(result.data.number, prefix + String(next).padStart(templates[prefix].digits, '0'));
    assert.equal(sequence(prefix), next + 1);
    return result.data;
  }
  for (const prefix of Object.keys(templates)) {
    for (const c of cases) await t.test(`${prefix}: ${c.name}`, async () => {
      const passes = FISCAL_BUYER_PREFIXES.has(prefix) ? c.valid : c.name !== 'RNC inválido';
      if (passes) { await accepted(prefix, c.id); return; }
      const next = sequence(prefix);
      const result = await request('/sales/invoice', 'POST', body(prefix, c.id));
      assert.equal(result.status, 400, JSON.stringify(result.data));
      if (FISCAL_BUYER_PREFIXES.has(prefix)) assert.equal(result.data.code, 'fiscal_buyer_required');
      else assert.match(result.data.error, /algoritmo de la DGII/);
      assert.equal(sequence(prefix), next);
      await accepted(prefix, cases[1].id);
    });
  }
  await t.test('tipos estrictos, espacios y Cedula sin tilde', async () => {
    for (const c of [{ identification: '  ', id_type: 'RNC' }, { identification: '131000002', id_type: null }, { identification: '131000002', id_type: 'Otro' }]) {
      assert.throws(() => assertFiscalBuyer(templates.B01, c), { code: 'fiscal_buyer_required' });
    }
    const cedula = insert('contacts', { company_id: cid, name: 'Cedula', id_type: 'Cedula', identification: '00113954093', is_client: 1 });
    await accepted('B01', cedula);
  });
  await t.test('borrador se emite solo después de completar el cliente', async () => {
    const next = sequence('B01');
    const draft = await request('/sales/invoice', 'POST', body('B01', cases[0].id, { draft: true }));
    assert.equal(draft.status, 201, JSON.stringify(draft.data));
    assert.equal(sequence('B01'), next);
    const rejected = await request(`/sales/invoice/${draft.data.id}`, 'PUT', body('B01', cases[0].id));
    assert.equal(rejected.status, 400);
    assert.equal(rejected.data.code, 'fiscal_buyer_required');
    assert.equal(sequence('B01'), next);
    run('UPDATE contacts SET identification=? WHERE id=?', '131000002', cases[0].id);
    const issued = await request(`/sales/invoice/${draft.data.id}`, 'PUT', body('B01', cases[0].id));
    assert.equal(issued.status, 200, JSON.stringify(issued.data));
    assert.equal(issued.data.number, 'B01' + String(next).padStart(templates.B01.digits, '0'));
    run('UPDATE contacts SET identification=NULL WHERE id=?', cases[0].id);
    const before = sequence('B01');
    const edit = await request(`/sales/invoice/${issued.data.id}`, 'PUT', body('B02', cases[0].id));
    assert.equal(edit.status, 400);
    assert.equal(edit.data.code, 'fiscal_buyer_required');
    assert.equal(sequence('B01'), before);
    await accepted('B01', cases[1].id);
  });
  await t.test('POS B14 conserva su mensaje y rechaza sin numerar', async () => {
    const account = get("SELECT id FROM bank_accounts WHERE company_id=? AND type='cash'", cid).id;
    const reg = await request('/pos/registers', 'POST', { name: 'Caja fiscal', cash_account_id: account, template_id: templates.B14.id });
    assert.equal(reg.status, 201, JSON.stringify(reg.data));
    const shift = await request('/pos/shifts', 'POST', { register_id: reg.data.id, opening_amount: 0 });
    assert.equal(shift.status, 201, JSON.stringify(shift.data));
    const next = sequence('B14');
    const result = await request('/pos/sales', 'POST', { ...body('B14', cases[0].id), shift_id: shift.data.id, payments: [{ method: 'cash', amount: 100 }] });
    assert.equal(result.status, 400, JSON.stringify(result.data));
    assert.equal(result.data.error, 'El comprobante de crédito fiscal requiere un cliente con RNC o cédula.');
    assert.equal(sequence('B14'), next);
    await accepted('B14', cases[1].id);
  });
  await t.test('recurrencia B01 registra el error sin numerar', async () => {
    const next = sequence('B01');
    const id = insert('recurring_docs', { company_id: cid, kind: 'invoice', contact_id: cases[0].id, template_id: templates.B01.id,
      frequency_unit: 'month', frequency_every: 1, start_date: today(), next_date: today(), active: 1,
      data: JSON.stringify({ lines }), payment_term_days: 0, generate_as: 'open', created_by: userId });
    runDue(cid);
    assert.match(get('SELECT last_error FROM recurring_docs WHERE id=?', id).last_error, /requiere un cliente con RNC o cédula válidos/);
    assert.equal(get('SELECT COUNT(*) n FROM sales_docs WHERE recurring_id=?', id).n, 0);
    assert.equal(sequence('B01'), next);
    await accepted('B01', cases[1].id);
  });
});
