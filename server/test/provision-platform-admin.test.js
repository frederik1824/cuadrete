import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = mkdtempSync(path.join(tmpdir(), 'platform-provision-test-'));
process.env.BACKUP_DIR = path.join(dir, 'backups');
const dbPath = path.join(dir, 'synthetic.db');
const script = path.join(root, 'scripts/provision-platform-admin.mjs');
const firstPassword = 'Synthetic-pass-123';
const secondPassword = 'Synthetic-pass-456';

function run(email, password, emails = 'first@synthetic.test,second@synthetic.test') {
  return spawnSync(process.execPath, [script], {
    cwd: root, encoding: 'utf8', env: { ...process.env, DB_PATH: dbPath, PLATFORM_EMAIL: email,
      PLATFORM_PASSWORD: password, PLATFORM_NAME: 'Administrador sintético', PLATFORM_ADMIN_EMAILS: emails },
  });
}

test('aprovisiona dos superadministradores en una empresa y reconoce el MFA', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = run('first@synthetic.test', firstPassword);
  assert.equal(first.status, 0, first.stderr);
  assert.doesNotMatch(first.stdout + first.stderr, new RegExp(firstPassword));
  const db = new DatabaseSync(dbPath);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);

  const second = run('second@synthetic.test', secondPassword);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /empresa de plataforma existente/);
  assert.doesNotMatch(second.stdout + second.stderr, new RegExp(secondPassword));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM (SELECT rnc FROM companies WHERE rnc IS NOT NULL GROUP BY rnc HAVING COUNT(*)>1)').get().n, 0);
  const companyId = db.prepare('SELECT company_id FROM users WHERE email=?').get('first@synthetic.test').company_id;
  const users = db.prepare('SELECT email, password_hash, email_verified_at, profile_id, company_id FROM users ORDER BY id').all();
  assert.ok(users.every((user) => user.email_verified_at));
  assert.ok(users.every((user) => user.profile_id));
  assert.ok(users.every((user) => user.company_id === companyId));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users u JOIN role_profiles p ON p.id=u.profile_id WHERE u.company_id=? AND p.name=\'Administrador\'').get(companyId).n, 2);

  const again = run('second@synthetic.test', 'irrelevant-synthetic-value');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /ya existe; no se modificó nada/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 2);
  const rejected = run('outsider@synthetic.test', 'Synthetic-pass-789');
  assert.notEqual(rejected.status, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 2);
  for (const result of [first, second, again, rejected]) {
    assert.doesNotMatch(result.stdout + result.stderr, /Synthetic-pass-(?:123|456|789)/);
  }
  db.close();

  process.env.DB_PATH = dbPath;
  process.env.PLATFORM_ADMIN_EMAILS = 'first@synthetic.test,second@synthetic.test';
  process.env.MFA_ENCRYPTION_KEY = 'synthetic-mfa-encryption-key';
  const { app } = await import('../src/index.js');
  async function login(email, password) {
    const payload = Buffer.from(JSON.stringify({ email, password }));
    const req = Readable.from([payload]);
    Object.assign(req, { method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json', 'content-length': String(payload.length) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, setHeader() {}, getHeader() {}, removeHeader() {}, writeHead(status) { this.statusCode = status; }, write() {}, end(chunk) { this.body = String(chunk || '{}'); } });
    await new Promise((resolve, reject) => { res.end = function (chunk) { this.body = String(chunk || '{}'); resolve(); }; app.handle(req, res, reject); });
    return { status: res.statusCode, data: JSON.parse(res.body) };
  }
  for (const [email, password] of [['first@synthetic.test', firstPassword], ['second@synthetic.test', secondPassword]]) {
    const result = await login(email, password);
    assert.equal(result.status, 200);
    assert.equal(result.data.mfa_required, true);
    assert.equal(result.data.mfa_setup_required, true);
  }
});
