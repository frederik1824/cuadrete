import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../src/lib.js';

test('hashPassword y verifyPassword usan el formato salt:hash y rechazan valores malformados', async () => {
  const stored = await hashPassword('Password-segura-123');
  assert.match(stored, /^[\da-f]{32}:[\da-f]{128}$/);
  assert.equal(await verifyPassword('Password-segura-123', stored), true);
  assert.equal(await verifyPassword('otra contraseña', stored), false);
  assert.equal(await verifyPassword('Password-segura-123', 'inválido'), false);
  assert.equal(await verifyPassword('Password-segura-123', 'salt:00'), false);
});
