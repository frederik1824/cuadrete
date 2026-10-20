import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const directory = mkdtempSync(path.join(tmpdir(), 'password-test-'));
process.env.DB_PATH = path.join(directory, 'test.db');
const { hashPassword, verifyPassword } = await import('../src/lib.js');

test('hashPassword y verifyPassword usan el formato salt:hash y rechazan valores malformados', async (t) => {
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const stored = await hashPassword('Password-segura-123');
  assert.match(stored, /^[\da-f]{32}:[\da-f]{128}$/);
  assert.equal(await verifyPassword('Password-segura-123', stored), true);
  assert.equal(await verifyPassword('otra contraseña', stored), false);
  assert.equal(await verifyPassword('Password-segura-123', 'inválido'), false);
  assert.equal(await verifyPassword('Password-segura-123', 'salt:00'), false);
});
