import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'platform-audit-coverage-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.PLATFORM_ADMIN_EMAILS = '';
process.env.ALLOW_DEMO_REGISTER = '1';
const express = (await import('express')).default;
const mounts = [];
const originalUse = express.application.use;
express.application.use = function (...args) {
  if (typeof args[0] === 'string') for (const fn of args.slice(1)) if (fn?.stack) mounts.push([args[0], fn]);
  return originalUse.apply(this, args);
};
const { app } = await import('../src/index.js');
express.application.use = originalUse;
const { get, all, run } = await import('../src/db.js');
const { hashToken } = await import('../src/lib.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');

// Cada mutación de plataforma requiere una acción de auditoría explícita. Al añadir una ruta,
// identifica su audit(req, 'acción') en el handler y agrega aquí método + ruta + acción.
const WRITE_AUDIT = new Map([
  ['POST /api/platform/rnc-registry/import', 'rnc_registry.import_started'],
  ['POST /api/platform/support/tickets/:id/messages', 'platform.support.replied'],
  ['PUT /api/platform/support/tickets/:id/status', 'platform.support.status_changed'],
  ['PUT /api/platform/support/tickets/:id/priority', 'platform.support.priority_changed'],
  ['POST /api/platform/mail/test', 'platform.mail.test_sent'],
  ['PUT /api/platform/billing/settings', 'platform.billing.settings.updated'],
  ['POST /api/platform/billing/reports/:id/review', 'platform.payment_report.approved|platform.payment_report.rejected'],
  ['POST /api/platform/companies/:id/purge', 'company.purged'],
  ['PUT /api/platform/companies/:id/subscription', 'platform.subscription.updated'],
  ['PUT /api/platform/companies/:id/modules', 'platform.modules.updated'],
  ['POST /api/platform/companies/:id/payments', 'platform.payment.recorded'],
  ['PUT /api/platform/plans/:id', 'platform.plan.updated'],
  ['POST /api/platform/reviews/:id/moderate', 'platform.review.approved|platform.review.rejected|platform.review.hidden'],
  ['POST /api/platform/backups/', 'platform.backup.created'],
  ['POST /api/platform/analytics/resources/collect', 'platform.analytics.resources_collected'],
  ['POST /api/platform/analytics/backfill', 'platform.analytics.backfill'],
  ['POST /api/platform/analytics/evaluate', 'platform.analytics.evaluate'],
  ['PUT /api/platform/analytics/settings', 'analytics.settings_changed'],
  ['PUT /api/platform/retention/templates/:key', 'platform.retention.template_updated'],
  ['POST /api/platform/retention/tasks', 'platform.retention.task_created'],
  ['POST /api/platform/retention/tasks/:id/close', 'platform.retention.task_closed'],
  ['POST /api/platform/retention/companies/:id/preview', 'platform.retention.contact_previewed'],
  ['POST /api/platform/retention/companies/:id/send', 'platform.retention.contact_sent'],
]);
function discoverWrites() {
  const routes = [];
  const walk = (layers, prefix) => {
    for (const layer of layers || []) {
      if (layer.route) for (const method of Object.keys(layer.route.methods)) {
        const verb = method.toUpperCase();
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(verb)) routes.push(`${verb} ${prefix + layer.route.path}`);
      } else if (layer.handle?.stack) walk(layer.handle.stack, prefix + (layer.path || ''));
    }
  };
  for (const [prefix, router] of mounts) walk(router.stack, prefix);
  return [...new Set(routes.filter((route) => route.startsWith('POST /api/platform/') || route.startsWith('PUT /api/platform/') || route.startsWith('PATCH /api/platform/') || route.startsWith('DELETE /api/platform/')))];
}
function request(method, url, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { resolve({ status: this.statusCode, body: String(chunk || '') }); } });
    app.handle(req, res, reject);
  });
}
async function register(email, name) {
  const response = await request('POST', '/auth/register', { name: 'Admin', email, password: 'Strong-pass-22', company_name: name, accept_terms: true, demo: true });
  return JSON.parse(response.body);
}

test('todas las escrituras de plataforma tienen acción de auditoría declarada', () => {
  const writes = discoverWrites();
  assert.deepEqual(writes.filter((route) => !WRITE_AUDIT.has(route)), [], 'escrituras nuevas sin mapear');
  assert.deepEqual([...WRITE_AUDIT.keys()].filter((route) => !writes.includes(route)), [], 'mapeos de rutas obsoletos');
  assert.ok([...WRITE_AUDIT.values()].every(Boolean));
});

test('lecturas sensibles, suscripción, plan, purga y respaldos registran auditoría y avisan a admins', async (t) => {
  const sent = [];
  setPlatformMailTransportForTests(async (_settings, message) => { sent.push(message); });
  t.after(() => { setPlatformMailTransportForTests(null); delete process.env.PLATFORM_ADMIN_EMAILS; rmSync(dir, { recursive: true, force: true }); });
  const root = await register('root@audit.test', 'Empresa raíz');
  const victim = await register('victim@audit.test', 'Empresa víctima');
  process.env.PLATFORM_ADMIN_EMAILS = 'root@audit.test,second@audit.test';
  run('UPDATE sessions SET mfa_verified_at=? WHERE token_hash=?', new Date().toISOString(), hashToken(root.token));
  const cid = root.user.company_id;
  assert.equal((await request('GET', '/platform/companies.csv', undefined, root.token)).status, 200);
  assert.equal((await request('GET', `/platform/companies/${cid}`, undefined, root.token)).status, 200);
  assert.ok(get("SELECT id FROM platform_audit WHERE action='platform.companies.exported' AND actor_user_id=?", root.user.id));
  assert.ok(get("SELECT id FROM platform_audit WHERE action='platform.company.viewed' AND target_company_id=?", cid));
  const plan = get("SELECT id FROM plans WHERE code='free'");
  assert.equal((await request('PUT', `/platform/companies/${cid}/subscription`, { plan_id: plan.id }, root.token)).status, 200);
  assert.ok(get("SELECT id FROM platform_audit WHERE action='platform.subscription.updated' AND target_company_id=?", cid));
  assert.equal((await request('PUT', `/platform/plans/${plan.id}`, { max_invoices: 1000 }, root.token)).status, 200);
  assert.ok(get("SELECT id FROM platform_audit WHERE action='platform.plan.updated'"));
  const created = await request('POST', '/platform/backups', {}, root.token);
  assert.equal(created.status, 201, created.body);
  assert.ok(get("SELECT id FROM platform_audit WHERE action='platform.backup.created'"));
  const file = JSON.parse(created.body).file;
  assert.equal((await request('GET', `/platform/backups/${file}/download`, undefined, root.token)).status, 200);
  assert.ok(get("SELECT id FROM platform_audit WHERE action='platform.backup.downloaded'"));
  run("UPDATE subscriptions SET status='canceled' WHERE company_id=?", victim.user.company_id);
  const purge = await request('POST', `/platform/companies/${victim.user.company_id}/purge`, { confirm: `ELIMINAR EMPRESA ${victim.user.company_id}` }, root.token);
  assert.equal(purge.status, 200, purge.body);
  assert.ok(get("SELECT id FROM platform_audit WHERE action='company.purged'"));
  await new Promise((resolve) => setImmediate(resolve));
  const alerts = sent.filter((mail) => mail.subject.startsWith('Acción de plataforma:'));
  assert.ok(alerts.length >= 6);
  assert.deepEqual(new Set(alerts.map((mail) => mail.to)), new Set(['root@audit.test', 'second@audit.test']));
  for (const mail of alerts) {
    assert.match(mail.text, /Acción:|Fecha y hora:|Actor:/);
    assert.doesNotMatch(`${mail.subject}\n${mail.text}`, /token|\.db|\/backups|devs_erp-/i);
  }
});
