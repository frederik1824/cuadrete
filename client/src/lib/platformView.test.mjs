import test from 'node:test';
import assert from 'node:assert/strict';
import { clearPlatformView, readPlatformView, resolvePlatformView } from './platformView.js';

test('platform view defaults to platform unless company was explicitly selected', () => {
  assert.equal(resolvePlatformView(null), 'platform');
  assert.equal(resolvePlatformView('platform'), 'platform');
  assert.equal(resolvePlatformView('company'), 'company');
});

test('platform view uses the default when session storage is unavailable', () => {
  assert.equal(readPlatformView({ getItem() { throw new Error('storage unavailable'); } }), 'platform');
});

test('clearing platform view restores the default after company was selected', () => {
  const values = new Map([['devs_erp_platform_view', 'company']]);
  const storage = {
    getItem(key) { return values.get(key) ?? null; },
    removeItem(key) { values.delete(key); },
  };
  assert.equal(readPlatformView(storage), 'company');
  clearPlatformView(storage);
  assert.equal(readPlatformView(storage), 'platform');
});

test('clearing platform view does not throw when storage is unavailable', () => {
  assert.doesNotThrow(() => clearPlatformView({ removeItem() { throw new Error('storage unavailable'); } }));
});
