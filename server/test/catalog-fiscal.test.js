import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-catalog-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert, run, ensureDefaults } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const base = '/api';
async function request(url, method='GET', body, auth) {
  return await new Promise((resolve,reject)=>{
    const bytes=body?Buffer.from(JSON.stringify(body)):Buffer.alloc(0);const req=Readable.from(bytes.length?[bytes]:[]);Object.assign(req,{method,url:base+url,headers:{'content-type':'application/json','content-length':String(bytes.length),...(auth?{authorization:`Bearer ${auth}`}:{})},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});
    const res=Object.create(app.response);Object.assign(res,{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},getHeader(k){return this.headers[k];},removeHeader(k){delete this.headers[k];},writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{});},write(){},end(chunk){try{resolve({status:this.statusCode,data:JSON.parse(String(chunk||'{}'))});}catch(e){reject(e);}}});
    app.handle(req,res,(e)=>e&&reject(e));
  });
}

test('catálogo fiscal: retención del 3 % para servicios técnicos y categorías de gasto en orden 01..11', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await request('/auth/register', 'POST', { name: 'Admin', email: 'cat@test.local', password: 'Strong-secret-123', company_name: 'Empresa Catálogo', accept_terms: true, demo: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const token = r.data.token, cid = r.data.user.company_id;
  const ret = (await request('/retentions', 'GET', undefined, token)).data;
  const tecnicos = ret.filter((x) => x.percentage === 3 && x.type === 'ISR');
  assert.equal(tecnicos.length, 1, 'una sola retención ISR del 3 %');
  assert.match(tecnicos[0].name, /Servicios técnicos y manuales/);
  assert.match(tecnicos[0].description, /IR-17/);
  assert.ok(ret.some((x) => x.type === 'ITBIS' && x.percentage === 100), 'sigue la retención de ITBIS 100 %');
  assert.ok(ret.some((x) => x.type === 'ISR' && x.percentage === 15), 'siguen las del 15 %');

  // Si el usuario la borra, no se vuelve a crear; y una empresa existente (sin la marca) la recibe una vez
  run('DELETE FROM retentions WHERE id=?', tecnicos[0].id);
  ensureDefaults(cid);
  assert.equal(get('SELECT COUNT(*) n FROM retentions WHERE company_id=? AND percentage=3 AND type=?', cid, 'ISR').n, 0);
  run("DELETE FROM catalog_updates WHERE company_id=? AND key='ley-30-26-servicios-tecnicos-3'", cid);
  ensureDefaults(cid); ensureDefaults(cid);
  assert.equal(get('SELECT COUNT(*) n FROM retentions WHERE company_id=? AND percentage=3 AND type=?', cid, 'ISR').n, 1);

  // Categorías de gasto (606): ascendente por código aunque se agreguen después
  const cats = (await request('/expense-categories', 'GET', undefined, token)).data;
  const codes = cats.map((c) => Number(c.code));
  assert.deepEqual(codes.slice(0, 11), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(cats[0].name, 'Gastos de personal');
});
