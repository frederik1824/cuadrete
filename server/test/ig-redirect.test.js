import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-ig-redirect-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');

after(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

async function request(pathname, method = 'GET', body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: pathname, headers: { accept: '*/*', ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...headers }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, {
      req,
      statusCode: 200,
      headers: {},
      setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
      getHeader(name) { return this.headers[name.toLowerCase()]; },
      removeHeader(name) { delete this.headers[name.toLowerCase()]; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
      write() {},
      end(body) {
        const responseBody = String(body || '');
        let data;
        try { data = JSON.parse(responseBody); } catch {}
        resolve({ status: this.statusCode, location: this.getHeader('Location'), cacheControl: this.getHeader('Cache-Control'), body: responseBody, data });
      },
    });
    app.handle(req, res, reject);
  });
}

const defaultLocation = '/?utm_source=instagram&utm_medium=social&utm_campaign=perfil&utm_content=bio';

test('el atajo redirige a la URL UTM fija sin caché', async () => {
  const response = await request('/ig');
  assert.equal(response.status, 302);
  assert.equal(response.location, defaultLocation);
  assert.match(response.cacheControl, /no-store/);
});

test('la barra final, el método HEAD y los slugs permitidos usan el contenido previsto', async () => {
  for (const pathname of ['/ig/']) {
    const response = await request(pathname);
    assert.equal(response.status, 302);
    assert.equal(response.location, defaultLocation);
  }

  const head = await request('/ig', 'HEAD');
  assert.equal(head.status, 302);
  assert.equal(head.location, defaultLocation);

  for (const [pathname, content] of [['/ig/historia', 'historia'], ['/ig/HISTORIA', 'historia'], ['/ig/reel-2', 'reel-2']]) {
    const response = await request(pathname);
    assert.equal(response.status, 302);
    assert.equal(response.location, `/?utm_source=instagram&utm_medium=social&utm_campaign=perfil&utm_content=${content}`);
  }
});

test('los segmentos inválidos caen a bio sin reflejar texto de la petición', async () => {
  const paths = [
    '/ig/%3Cscript%3E',
    '/ig/a%2Fb',
    `/ig/${'a'.repeat(41)}`,
    '/ig/..%2Fapi',
    '/ig/%0d%0aSet-Cookie:x',
  ];

  for (const pathname of paths) {
    const response = await request(pathname);
    assert.equal(response.status, 302, pathname);
    assert.equal(response.location, defaultLocation, pathname);
    assert.equal(response.location.includes(decodeURIComponent(pathname.slice('/ig/'.length))), false, pathname);
  }
});

test('la consulta de entrada no se copia y la API conserva su respuesta', async () => {
  const withQuery = await request('/ig?foo=bar&utm_source=otro');
  assert.equal(withQuery.status, 302);
  assert.equal(withQuery.location, defaultLocation);
  assert.equal(withQuery.location.includes('foo'), false);
  assert.equal(withQuery.location.includes('otro'), false);

  const health = await request('/api/health');
  assert.equal(health.status, 200);
  assert.equal(JSON.parse(health.body).ok, true);

  const registration = await request('/api/auth/register', 'POST', {
    name: 'IG regression', email: 'ig-regression@example.test', password: 'Strong-secret-123',
    company_name: 'IG regression', accept_terms: true, demo: true,
  });
  assert.equal(registration.status, 201);
  const missingApiRoute = await request('/api/ig-redirect-regression-missing', 'GET', undefined, { authorization: `Bearer ${registration.data.token}` });
  assert.equal(missingApiRoute.status, 404);
});
