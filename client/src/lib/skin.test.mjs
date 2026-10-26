import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSkin, normalizeUserSkin, resolveSkin, SKIN_STORAGE_KEY, SKINS } from './skin.mjs';

test('skins define the selectable visual styles', () => {
  assert.deepEqual(SKINS.map(({ id }) => id), ['default', 'flox', 'fiscalpro']);
  assert.equal(SKIN_STORAGE_KEY, 'devs_erp_skin');
});

test('normalizeSkin accepts supported values and defaults invalid values', () => {
  assert.equal(normalizeSkin('default'), 'default');
  assert.equal(normalizeSkin('flox'), 'flox');
  assert.equal(normalizeSkin('fiscalpro'), 'fiscalpro');
  for (const value of ['other', '', 'FLOX', 'fiscal-pro', 'Default', null, undefined, 1]) {
    assert.equal(normalizeSkin(value), 'default');
  }
});

test('user preference overrides company skin or follows it', () => {
  assert.equal(normalizeUserSkin('company'), 'company');
  assert.equal(normalizeUserSkin('default'), 'default');
  assert.equal(normalizeUserSkin('flox'), 'flox');
  assert.equal(normalizeUserSkin('fiscalpro'), 'fiscalpro');
  for (const company of ['default', 'flox', 'fiscalpro']) {
    assert.equal(resolveSkin('company', company), company);
    assert.equal(resolveSkin('default', company), 'default');
    assert.equal(resolveSkin('flox', company), 'flox');
    assert.equal(resolveSkin('fiscalpro', company), 'fiscalpro');
  }
  for (const value of [null, undefined, '', 'FLOX', 'Company', 1]) assert.equal(normalizeUserSkin(value), 'company');
  assert.equal(resolveSkin('company', 'FLOX'), 'default');
});
