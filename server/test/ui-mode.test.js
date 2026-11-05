import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-ui-mode-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const base = '/api';
async function request(url, method='GET', body, auth) {
  return await new Promise((resolve,reject)=>{
    const bytes=body?Buffer.from(JSON.stringify(body)):Buffer.alloc(0);const req=Readable.from(bytes.length?[bytes]:[]);Object.assign(req,{method,url:base+url,headers:{'content-type':'application/json','content-length':String(bytes.length),...(auth?{authorization:`Bearer ${auth}`}:{})},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});
    const res=Object.create(app.response);Object.assign(res,{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},getHeader(k){return this.headers[k];},removeHeader(k){delete this.headers[k];},writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{});},write(){},end(chunk){try{resolve({status:this.statusCode,data:JSON.parse(String(chunk||'{}'))});}catch(e){reject(e);}}});
    app.handle(req,res,(e)=>e&&reject(e));
  });
}

test('modos de interfaz: persistencia, autorización y aislamiento por empresa', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = await request('/auth/register', 'POST', { name: 'Admin A', email: 'mode-a@test.local', password: 'Strong-secret-123', company_name: 'Empresa A', accept_terms: true, demo: true });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  const tokenA = a.data.token; const cidA = a.data.user.company_id;
  assert.equal(a.data.company.ui_mode, 'advanced');
  assert.equal(a.data.company.ui_mode_pending, 1);
  assert.equal(Object.hasOwn(a.data.company, 'ecf_settings'), false);
  const me = await request('/auth/me', 'GET', undefined, tokenA);
  assert.equal(me.data.company.ui_mode, 'advanced'); assert.equal(me.data.company.ui_mode_pending, 1);

  const beforeItems = get('SELECT COUNT(*) n FROM items WHERE company_id=?', cidA).n;
  const beforeInvoices = get('SELECT COUNT(*) n FROM sales_docs WHERE company_id=?', cidA).n;
  const changed = await request('/company/ui-mode', 'PUT', { mode: 'simple' }, tokenA);
  assert.equal(changed.status, 200); assert.deepEqual(changed.data, { ui_mode: 'simple', ui_mode_pending: 0 });
  assert.equal(get('SELECT COUNT(*) n FROM items WHERE company_id=?', cidA).n, beforeItems);
  assert.equal(get('SELECT COUNT(*) n FROM sales_docs WHERE company_id=?', cidA).n, beforeInvoices);

  const cidB = insert('companies', { name: 'Empresa B' });
  const adminB = insert('users', { company_id: cidB, name: 'Admin B', email: 'mode-b@test.local', password_hash: 'x', role: 'admin' });
  const tokenB = 'mode-b-token'; insert('sessions', { token: hashToken(tokenB), token_hash: hashToken(tokenB), user_id: adminB });
  assert.equal(get('SELECT ui_mode FROM companies WHERE id=?', cidB).ui_mode, 'advanced');
  assert.equal(get('SELECT ui_mode_pending FROM companies WHERE id=?', cidB).ui_mode_pending, 0);
  assert.equal((await request('/company', 'GET', undefined, tokenB)).data.ui_mode, 'advanced');

  const userId = insert('users', { company_id: cidA, name: 'Usuario A', email: 'mode-user@test.local', password_hash: 'x', role: 'user' });
  const userToken = 'mode-user-token'; insert('sessions', { token: hashToken(userToken), token_hash: hashToken(userToken), user_id: userId });
  assert.equal((await request('/company/ui-mode', 'PUT', { mode: 'advanced' }, userToken)).status, 403);
  assert.equal((await request('/company/ui-mode', 'PUT', { mode: 'invalid' }, tokenA)).status, 400);
  assert.equal(get('SELECT ui_mode FROM companies WHERE id=?', cidB).ui_mode, 'advanced');
  const fresh = await request('/auth/me', 'GET', undefined, tokenA);
  assert.equal(Object.hasOwn(fresh.data.company, 'ecf_settings'), false);
  assert.deepEqual(Object.keys(fresh.data.company).sort(), ['address','city','created_at','currency','email','id','invoice_terms','logo','modules','name','phone','regime','rnc','trade_name','ui_mode','ui_mode_pending','ui_skin','website'].sort());
});
