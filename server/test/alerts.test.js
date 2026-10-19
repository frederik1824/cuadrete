import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-alerts-'));
process.env.DB_PATH = path.join(dir, 'alerts.db');
process.env.PLATFORM_ALERT_EMAIL = 'ops@example.test';
const { checkAlerts, resetAlertsForTests } = await import('../src/alerts.js');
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
