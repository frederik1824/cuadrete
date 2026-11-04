import { app } from '../../src/index.js';
import { Readable } from 'node:stream';
async function call(url, method = 'GET', body, token) {
  return await new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method, url: `/api${url}`, headers: { ...(body ? { 'content-type': 'application/json', 'content-length': String(bytes.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; },
      removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); },
      write() {}, end(chunk) { resolve({ response: { status: this.statusCode, headers: { get: (k) => this.headers[k.toLowerCase()] } }, text: String(chunk ?? '') }); },
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

process.on('message', async ({ token }) => {
  const { response, text } = await call('/reports/dgii-607?from=2000-01-01', 'GET', undefined, token);
  process.send({ status: response.status, text });
});
process.send({ ready: true });
