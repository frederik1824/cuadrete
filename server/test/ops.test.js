import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-ops-'));
process.env.DB_PATH = path.join(dir, 'health.db');
const { app } = await import('../src/index.js');

function request(url) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    Object.assign(req, { method: 'GET', url, headers: {}, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      getHeader(name) { return this.headers[name]; },
      removeHeader(name) { delete this.headers[name]; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
      write() {},
      end(chunk) {
        let body = {};
        try { body = JSON.parse(String(chunk || '{}')); } catch { body = String(chunk); }
        resolve({ status: this.statusCode, body });
      },
    });
    app.handle(req, res, reject);
  });
}

test('/api/health realiza comprobación y no expone datos sensibles', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const response = await request('/api/health');
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.body).sort(), ['db', 'ok', 'uptime', 'version']);
  assert.equal(response.body.ok, true);
  assert.equal(response.body.db, 'ok');
  assert.equal(JSON.stringify(response.body).includes(dir), false);
});
