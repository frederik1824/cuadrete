import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSkin, SKIN_STORAGE_KEY, SKINS } from './skin.mjs';

test('skins define the selectable visual styles', () => {
  assert.deepEqual(SKINS.map(({ id }) => id), ['default', 'flox']);
  assert.equal(SKIN_STORAGE_KEY, 'devs_erp_skin');
});

test('normalizeSkin accepts supported values and defaults invalid values', () => {
  assert.equal(normalizeSkin('default'), 'default');
  assert.equal(normalizeSkin('flox'), 'flox');
  for (const value of ['other', '', 'FLOX', 'Default', null, undefined, 1]) {
    assert.equal(normalizeSkin(value), 'default');
  }
});
