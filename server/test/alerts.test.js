import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-alerts-'));
process.env.DB_PATH = path.join(dir, 'alerts.db');
process.env.PLATFORM_ALERT_EMAIL = 'ops@example.test';
const { checkAlerts, checkAuditChain, platformHealth, resetAlertsForTests, startAlertsScheduler } = await import('../src/alerts.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');

test('alertas de respaldo fallido y atrasado tienen limitación de repetición', async (t) => {
  t.after(() => { setPlatformMailTransportForTests(null); rmSync(dir, { recursive: true, force: true }); });
  resetAlertsForTests();
  const messages = [];
  setPlatformMailTransportForTests(async (_settings, message) => messages.push(message));
  const now = Date.now();
  const backups = [{ status: 'error', created_at: new Date(now).toISOString() }];
  const options = { now, backups, diskPath: dir };
  const first = await checkAlerts(options);
  const second = await checkAlerts(options);
  assert.deepEqual(first.sent.sort(), ['backup-failed', 'backup-stale']);
  assert.equal(second.sent.length, 0);
  assert.equal(messages.length, 2);
});

test('un respaldo fallido antiguo, superado por uno correcto posterior, no genera alerta', async () => {
  resetAlertsForTests();
  const sent = [];
  const now = Date.parse('2026-10-15T12:00:00Z');
  const backups = [
    { status: 'ok', created_at: '2026-10-15T11:00:00Z' },
    { status: 'error', created_at: '2026-10-14T03:00:00Z' },
  ];
  const result = await checkAlerts({ now, backups, send: async (...args) => { sent.push(args[0]); return true; } });
  assert.ok(!result.problems.includes('backup-failed'));
  const newerFailure = [{ status: 'error', created_at: '2026-10-15T11:30:00Z' }, ...backups];
  const second = await checkAlerts({ now, backups: newerFailure, send: async () => true });
  assert.ok(second.problems.includes('backup-failed'));
});

test('el arranque conserva el primer chequeo general tras el intervalo y verifica solo la cadena a los 60 s', async () => {
  let generalChecks = 0;
  let auditChecks = 0;
  const timer = startAlertsScheduler({
    check: async () => { generalChecks += 1; },
    auditCheckDelayMs: 5,
    intervalMs: 50,
    auditCheck: async () => { auditChecks += 1; },
  });
  assert.equal(generalChecks, 0);
  assert.equal(auditChecks, 0);
  await new Promise((resolve) => setTimeout(resolve, 70));
  clearInterval(timer);
  assert.equal(generalChecks, 1);
  assert.equal(auditChecks, 1);
});

test('la comprobación aislada alerta solo cuando falla la cadena y actualiza platformHealth', async () => {
  resetAlertsForTests();
  const sent = [];
  const state = await checkAuditChain({
    now: Date.parse('2026-10-21T12:00:00Z'),
    verify: () => ({ ok: false, rows: 20, broken: [{ company_id: 1, id: 4, reason: 'test' }] }),
    send: async (...args) => { sent.push(args); return true; },
  });
  assert.deepEqual(state, { checked_at: '2026-10-21T12:00:00.000Z', ok: false, rows: 20, broken_count: 1 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'audit-chain-broken');
  assert.deepEqual(platformHealth().audit_chain, state);
});
