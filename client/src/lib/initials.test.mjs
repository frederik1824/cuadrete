import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AVATAR_TONES, avatarClass, avatarTone, initials } from './initials.mjs';

test('initials devuelve 1-2 letras en mayúsculas para nombres simples y compuestos', () => {
  assert.equal(initials('Juan'), 'J');
  assert.equal(initials('juan pérez'), 'JP');
  assert.equal(initials('Cliente Uno'), 'CU');
  assert.equal(initials('Banco Popular Dominicano'), 'BP');
});

test('initials maneja vacíos, espacios múltiples, tildes y caracteres raros', () => {
  assert.equal(initials(''), '');
  assert.equal(initials('   '), '');
  assert.equal(initials(null), '');
  assert.equal(initials(undefined), '');
  assert.equal(initials(12345), '');
  assert.equal(initials('--- *** !!!'), '');
  assert.equal(initials('   Ángel   Óscar  '), 'AO');
  assert.equal(initials('Érika'), 'E');
  assert.equal(initials('Ñoño Ibáñez'), 'NI');
  assert.equal(initials('«Ferretería» & Asociados, S.R.L.'), 'FA');
  assert.equal(initials('(Cliente) #1 Comercial'), 'CC');
});

test('avatarTone y avatarClass reparten en 5 tonos de forma estable por suma de códigos', () => {
  assert.equal(AVATAR_TONES, 5);
  const code = initials('Cliente Uno'); // 'CU' -> 67 + 85 = 152 -> 152 % 5 = 2
  assert.equal(code, 'CU');
  assert.equal(avatarTone('Cliente Uno'), (67 + 85) % 5);
  assert.equal(avatarClass('Cliente Uno'), 'skin-avatar skin-avatar--2');
  assert.equal(avatarClass('  cliente   uno '), 'skin-avatar skin-avatar--2');
  assert.equal(avatarTone(''), 0);
  assert.equal(avatarClass(''), 'skin-avatar skin-avatar--0');

  for (const sample of ['Ana', 'Bruno Díaz', 'Carlos Ruiz', 'Diana Gómez', 'Elena Solís', 'Ferretería Popular']) {
    const tone = avatarTone(sample);
    assert.equal(Number.isInteger(tone) && tone >= 0 && tone < AVATAR_TONES, true);
    assert.match(avatarClass(sample), /^skin-avatar skin-avatar--[0-4]$/);
  }
});
