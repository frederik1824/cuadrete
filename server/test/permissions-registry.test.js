import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-permission-registry-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
const express = (await import('express')).default;
const mounts = [];
const originalUse = express.application.use;
express.application.use = function patchedUse(...args) {
  if (typeof args[0] === 'string') for (const fn of args.slice(1)) if (fn?.stack) mounts.push([args[0], fn]);
  return originalUse.apply(this, args);
};
await import('../src/index.js');
express.application.use = originalUse;
const { EXEMPT_ROUTE_REGISTRY } = await import('../src/permissions.js');

function discoverRoutes() {
  const routes = [];
  const walk = (layers, prefix) => {
    for (const layer of layers || []) {
      if (layer.route) for (const method of Object.keys(layer.route.methods)) routes.push({ method: method.toUpperCase(), path: prefix + layer.route.path });
      else if (layer.handle?.stack) walk(layer.handle.stack, prefix + (layer.path || ''));
    }
  };
  for (const [prefix, router] of mounts) walk(router.stack, prefix);
  return routes.filter(({ path: routePath }) => /^\/api\/(legal|account|tours|notifications|platform|support|subscription)(\/|$)/.test(routePath));
}

test('el registro enumera exactamente las rutas de prefijos exentos', (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const mounted = discoverRoutes();
  const key = ({ method, path: routePath }) => `${method} ${routePath}`;
  const actual = new Set(mounted.map(key));
  const registered = EXEMPT_ROUTE_REGISTRY.map(key);
  const duplicate = registered.filter((route, i) => registered.indexOf(route) !== i);
  const missing = [...actual].filter((route) => !registered.includes(route));
  const obsolete = registered.filter((route) => !actual.has(route));
  assert.deepEqual(duplicate, [], `entradas duplicadas: ${duplicate.join(', ')}`);
  assert.deepEqual(missing, [], `rutas exentas sin registrar: ${missing.join(', ')}`);
  assert.deepEqual(obsolete, [], `entradas obsoletas: ${obsolete.join(', ')}`);
  assert.ok(EXEMPT_ROUTE_REGISTRY.every((route) => route.guard.trim()), 'cada ruta debe explicar su guardia propia');
});
