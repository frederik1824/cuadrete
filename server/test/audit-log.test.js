import { test } from 'node:test';
import assert from 'node:assert/strict';

await import('../src/index.js');
const { auditLog } = await import('../src/audit-log.js');
const { db, get, insert, tx } = await import('../src/db.js');
const { verifyAuditChain, latestAuditHashes } = await import('../src/audit-log.js');

test('audit_log encadena por empresa, redacta secretos y solo acepta escritura transaccional', () => {
  const companyA = insert('companies', { name: 'Audit A' });
  const companyB = insert('companies', { name: 'Audit B' });
  assert.throws(() => auditLog(companyA, { action: 'x', entity: 'y' }), /dentro de tx/);
  tx(() => auditLog(companyA, { userId: 7, ip: '127.0.0.1', action: 'created', entity: 'user', entityId: 7,
    after: { name: 'Ana', password_hash: 'PW_HASH_SENTINEL', mail_settings: { pass: 'SMTP_PASS_SENTINEL' }, nested: { totp_secret: 'TOTP_SENTINEL' } } }));
  tx(() => auditLog(companyA, { action: 'updated', entity: 'user', entityId: 7, before: { name: 'Ana' }, after: { name: 'Bea' } }));
  tx(() => auditLog(companyB, { action: 'created', entity: 'item', entityId: 1, after: { name: 'B item' } }));
  const a = db.prepare('SELECT * FROM audit_log WHERE company_id=? ORDER BY id').all(companyA);
  assert.equal(a.length, 2);
  assert.equal(a[0].prev_hash, 'GENESIS');
  assert.equal(a[1].prev_hash, a[0].hash);
  assert.doesNotMatch(JSON.stringify(a), /PW_HASH_SENTINEL|SMTP_PASS_SENTINEL|TOTP_SENTINEL/);
  assert.equal(verifyAuditChain(companyA).ok, true);
  assert.equal(verifyAuditChain(companyB).ok, true);
  assert.equal(latestAuditHashes()[String(companyA)], a[1].hash);
  tx(() => auditLog(companyB, { action: 'large', entity: 'test', after: { payload: 'x'.repeat(40_000) } }));
  const truncated = JSON.parse(get('SELECT after_json FROM audit_log WHERE company_id=? ORDER BY id DESC LIMIT 1', companyB).after_json);
  assert.deepEqual(truncated, { _truncated: true, bytes: Buffer.byteLength(JSON.stringify({ payload: 'x'.repeat(40_000) })) });
  assert.equal(verifyAuditChain(companyB).ok, true);
  assert.throws(() => db.prepare('UPDATE audit_log SET action=? WHERE id=?').run('altered', a[0].id), /solo inserción/);
  assert.throws(() => db.prepare('DELETE FROM audit_log WHERE id=?').run(a[0].id), /purga autorizada/);
});

test('la auditoría revierte con tx y detecta contenido alterado y huecos', async () => {
  const cid = insert('companies', { name: 'Audit tamper' });
  assert.throws(() => tx(() => { auditLog(cid, { action: 'rollback', entity: 'test' }); throw new Error('rollback marker'); }), /rollback marker/);
  assert.equal(get('SELECT COUNT(*) n FROM audit_log WHERE company_id=?', cid).n, 0);
  tx(() => auditLog(cid, { action: 'one', entity: 'test' }));
  tx(() => auditLog(cid, { action: 'two', entity: 'test' }));
  tx(() => auditLog(cid, { action: 'three', entity: 'test' }));
  db.exec('DROP TRIGGER audit_log_no_update; DROP TRIGGER audit_log_no_delete;');
  try {
    const ids = db.prepare('SELECT id FROM audit_log WHERE company_id=? ORDER BY id').all(cid).map((row) => row.id);
    db.prepare('UPDATE audit_log SET after_json=? WHERE id=?').run('{"tampered":true}', ids[0]);
    db.prepare('DELETE FROM audit_log WHERE id=?').run(ids[1]);
    const result = verifyAuditChain(cid);
    assert.equal(result.ok, false);
    assert.ok(result.broken.some((row) => row.id === ids[0] && /hash no coincide/.test(row.reason)));
    assert.ok(result.broken.some((row) => row.id === ids[2] && /prev_hash no coincide/.test(row.reason)));
    const { checkAlerts, platformHealth, resetAlertsForTests } = await import('../src/alerts.js');
    resetAlertsForTests();
    const alerted = [];
    await checkAlerts({ now: Date.now() + 10, backups: [], diskPath: '/path/not/present', send: async (key) => { alerted.push(key); return true; } });
    assert.equal(alerted.filter((key) => key === 'audit-chain-broken').length, 1);
    assert.equal(platformHealth().audit_chain.ok, false);
  } finally {
    db.exec(`CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log es de solo inserción'); END;
      CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log WHEN NOT EXISTS (SELECT 1 FROM audit_log_purge WHERE company_id=OLD.company_id)
      BEGIN SELECT RAISE(ABORT, 'audit_log solo se elimina durante una purga autorizada'); END;`);
  }
});
