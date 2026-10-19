import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-item-image-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, insert, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const base = '/api';
let token, cid, registerId, shiftId, invoiceId, itemId;
async function request(url, method='GET', body, auth=token) {
  return await new Promise((resolve,reject)=>{
    const bytes=body?Buffer.from(JSON.stringify(body)):Buffer.alloc(0);const req=Readable.from(bytes.length?[bytes]:[]);Object.assign(req,{method,url:base+url,headers:{'content-type':'application/json','content-length':String(bytes.length),...(auth?{authorization:`Bearer ${auth}`}:{})},socket:{remoteAddress:'127.0.0.1'},httpVersion:'1.1'});
    const res=Object.create(app.response);Object.assign(res,{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},getHeader(k){return this.headers[k];},removeHeader(k){delete this.headers[k];},writeHead(s,h){this.statusCode=s;Object.assign(this.headers,h||{});},write(){},end(chunk){try{resolve({status:this.statusCode,data:JSON.parse(String(chunk||'{}'))});}catch(e){reject(e);}}});
    app.handle(req,res,(e)=>e&&reject(e));
  });
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
test('imagen de producto: se guarda, se aísla por empresa y se valida; productos nuevos no venden sin stock', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let x = await request('/auth/register', 'POST', { name: 'A', email: 'a@test.local', password: 'Strong-secret-123', company_name: 'Img A', accept_terms: true, demo: true });
  assert.equal(x.status, 201, JSON.stringify(x.data)); token = x.data.token; cid = x.data.user.company_id;
  x = await request('/items', 'POST', { type: 'product', name: 'Con foto', price: 10, cost: 5, track_inventory: 1 });
  assert.equal(x.status, 201); const id = x.data.id;
  assert.equal(x.data.allow_negative, 0, 'un producto nuevo no permite vender en negativo');
  assert.equal((await request(`/items/${id}/image`, 'PUT', { image: 'data:text/html;base64,PGI+' })).status, 400);
  // Un archivo que dice ser PNG pero no lo es se rechaza.
  assert.equal((await request(`/items/${id}/image`, 'PUT', { image: 'data:image/png;base64,' + Buffer.from('no soy una imagen').toString('base64') })).status, 400);
  // Demasiado pesado de entrada (> 1.5 MB).
  assert.equal((await request(`/items/${id}/image`, 'PUT', { image: 'data:image/png;base64,' + Buffer.alloc(1_700_000, 1).toString('base64') })).status, 400);
  const put = await request(`/items/${id}/image`, 'PUT', { image: PNG });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  // El servidor la re-codifica a WebP: ni lo guardado ni la miniatura son el archivo original.
  assert.match(put.data.thumb, /^data:image\/webp;base64,/);
  assert.match((await request(`/items/${id}/image`)).data.image, /^data:image\/webp;base64,/);
  assert.equal(get('SELECT thumb FROM items WHERE id=?', id).thumb, put.data.thumb);
  // Cupo por plan: con el plan Gratis (25 MB) un archivo más que lo desborde se rechaza.
  const used = (await request('/images/usage')).data;
  assert.equal(used.images, 1); assert.equal(used.quota_bytes, 25 * 1024 * 1024);
  const filler = insert('items', { company_id: cid, type: 'product', name: 'Otro', price: 1 });
  insert('item_images', { company_id: cid, item_id: filler, data: 'x'.repeat(used.quota_bytes - used.bytes - 100) });
  assert.equal((await request(`/items/${id}/image`, 'PUT', { image: PNG })).status, 200, 'reemplazar la misma imagen no suma dos veces');
  const third = (await request('/items', 'POST', { type: 'product', name: 'Tercero', price: 1 })).data.id;
  assert.equal((await request(`/items/${third}/image`, 'PUT', { image: PNG })).status, 409);
  run('DELETE FROM item_images WHERE item_id=?', filler);
  let other = await request('/auth/register', 'POST', { name: 'B', email: 'b@test.local', password: 'Strong-secret-123', company_name: 'Img B', accept_terms: true, demo: true });
  const tokenB = other.data.token;
  assert.equal((await request(`/items/${id}/image`, 'PUT', { image: PNG }, tokenB)).status, 404);
  assert.equal((await request(`/items/${id}/image`, 'GET', undefined, tokenB)).data.image, null);
  assert.equal((await request(`/items/${id}/image`, 'DELETE', undefined, tokenB)).status, 404);
  assert.equal((await request(`/items/${id}/image`, 'DELETE')).status, 200);
  assert.equal(get('SELECT thumb FROM items WHERE id=?', id).thumb, null);
  assert.equal(all('SELECT id FROM item_images WHERE item_id=?', id).length, 0);
  // Sin existencias no se mueve inventario saliente: el movimiento negativo se rechaza.
  const { addMovement } = await import('../src/lib.js');
  assert.throws(() => addMovement(cid, { item_id: id, date: '2026-10-15', quantity: -1, ref_type: 'sale', ref_id: 1 }), /No hay suficiente/);
});
