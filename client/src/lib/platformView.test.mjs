import test from 'node:test';
import assert from 'node:assert/strict';
import { readPlatformView, resolvePlatformView } from './platformView.js';

test('platform view defaults to platform unless company was explicitly selected', () => {
  assert.equal(resolvePlatformView(null), 'platform');
  assert.equal(resolvePlatformView('platform'), 'platform');
  assert.equal(resolvePlatformView('company'), 'company');
});

test('platform view uses the default when session storage is unavailable', () => {
  assert.equal(readPlatformView({ getItem() { throw new Error('storage unavailable'); } }), 'platform');
});
