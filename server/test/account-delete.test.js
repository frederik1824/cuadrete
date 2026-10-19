import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-account-delete-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
const { app } = await import('../src/index.js');
  const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');

function request(method, url, token, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(n,v){this.headers[n]=v;}, getHeader(n){return this.headers[n];}, removeHeader(n){delete this.headers[n];}, writeHead(s){this.statusCode=s;}, write(){}, end(chunk){let data; try{data=JSON.parse(String(chunk));}catch{data=String(chunk);} resolve({status:this.statusCode,data});} });
    app.handle(req,res,(error)=>resolve({status:500,data:String(error)}));
  });
}
const register = async (email, name) => (await request('POST','/auth/register','',{name,email,password:'clave-segura-123',company_name:name,accept_terms:true})).data;
function counts(cid) {
  const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  return Object.fromEntries(tables.map(({name}) => [name, all(`PRAGMA table_info("${name}")`).some(c=>c.name==='company_id') ? get(`SELECT COUNT(*) n FROM "${name}" WHERE company_id=?`,cid).n : null]));
}

test('elimina inmediatamente datos de la empresa, libera correos y conserva otras empresas', async (t) => {
  t.after(() => { setPlatformMailTransportForTests(null); rmSync(tempDir,{recursive:true,force:true}); });
  const mail = [];
  setPlatformMailTransportForTests(async (_settings,message) => mail.push(message));
  const other = await register('otra@delete.test','Otra empresa');
  const owner = await register('owner@delete.test','Empresa a eliminar');
  const cid = owner.company.id; const otherCid = other.company.id;
  const beforeOther = counts(otherCid);
  const badPassword = await request('POST','/account/delete',owner.token,{password:'incorrecta',confirm:'ELIMINAR MI CUENTA'});
  assert.equal(badPassword.status,401);
  assert.ok(get('SELECT id FROM companies WHERE id=?',cid));
  assert.equal((await request('POST','/account/delete',owner.token,{password:'clave-segura-123',confirm:'NO'})).status,400);
  const result = await request('POST','/account/delete',owner.token,{password:'clave-segura-123',confirm:'ELIMINAR MI CUENTA'});
  assert.deepEqual(result.data,{ok:true});
  assert.equal(get('SELECT id FROM companies WHERE id=?',cid),undefined);
  for (const [table,n] of Object.entries(counts(cid))) if (n !== null) assert.equal(n,0,`${table} conservó filas`);
  assert.deepEqual(counts(otherCid),beforeOther);
  assert.equal(get('SELECT id FROM users WHERE email=?','owner@delete.test'),undefined);
  assert.equal((await request('GET','/auth/me',owner.token)).status,401);
  assert.ok(mail.some(m=>m.to==='owner@delete.test' && m.subject==='Tu cuenta de CUÁDRATE fue eliminada'));
  assert.ok(get("SELECT id FROM platform_audit WHERE action='company.deleted_by_owner' AND detail LIKE ?",`%${cid}%`));
});

test('solo administradores pueden borrar y empresas que alojan superadministrador se rechazan', async () => {
  const owner = await register('admin2@delete.test','Empresa protegida');
  const userId = insert('users',{company_id:owner.company.id,name:'Empleado',email:'empleado@delete.test',password_hash:get('SELECT password_hash FROM users WHERE id=?',get('SELECT id FROM users WHERE email=?','admin2@delete.test').id).password_hash,role:'user',active:1});
  const token='session-user-delete'; insert('sessions',{token,token_hash:hashToken(token),user_id:userId,expires_at:new Date(Date.now()+3600000).toISOString()});
  assert.equal((await request('POST','/account/delete',token,{password:'clave-segura-123',confirm:'ELIMINAR MI CUENTA'})).status,403);
  const platformEmail=process.env.PLATFORM_ADMIN_EMAILS; process.env.PLATFORM_ADMIN_EMAILS='platform@delete.test';
  insert('users',{company_id:owner.company.id,name:'Platform',email:'platform@delete.test',password_hash:'x',role:'admin',active:1});
  const protectedResult=await request('POST','/account/delete',owner.token,{password:'clave-segura-123',confirm:'ELIMINAR MI CUENTA'});
  assert.equal(protectedResult.status,400); assert.ok(get('SELECT id FROM companies WHERE id=?',owner.company.id));
  if(platformEmail===undefined) delete process.env.PLATFORM_ADMIN_EMAILS; else process.env.PLATFORM_ADMIN_EMAILS=platformEmail;
});

test('2FA sin código se rechaza y quinto intento fallido queda limitado', async (t) => {
  const owner=await register('limite@delete.test','Empresa límite'); const uid=get('SELECT id FROM users WHERE email=?','limite@delete.test').id;
  insert('user_mfa',{user_id:uid,secret_enc:'invalid-but-unused',enabled_at:new Date().toISOString()});
  assert.equal((await request('POST','/account/delete',owner.token,{password:'clave-segura-123',confirm:'ELIMINAR MI CUENTA'})).status,401);
  for(let i=0;i<5;i++) await request('POST','/account/delete',owner.token,{password:'mala',confirm:'ELIMINAR MI CUENTA'});
  assert.equal((await request('POST','/account/delete',owner.token,{password:'mala',confirm:'ELIMINAR MI CUENTA'})).status,429);
  assert.ok(get('SELECT id FROM companies WHERE id=?',owner.company.id));
  t.after(()=>rmSync(tempDir,{recursive:true,force:true}));
});
