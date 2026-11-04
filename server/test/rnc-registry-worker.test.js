import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

test('el worker del padrón no importa la base principal, ni directa ni transitivamente', () => {
  const visited = new Set();
  const worker = new URL('../src/rnc-registry-worker.js', import.meta.url);
  function visit(url) {
    if (visited.has(url.href)) return;
    visited.add(url.href);
    assert.ok(!['db.js', 'lib.js', 'migrations.js'].includes(basename(fileURLToPath(url))),
      `Dependencia prohibida del worker: ${url.href}`);
    const source = readFileSync(url, 'utf8');
    // Imports estáticos, reexports e imports dinámicos con ruta literal.
    const imports = /(?:\b(?:import|export)\s+(?:[^;'"()]*?\s+from\s*)?|\bimport\s*\(\s*)['"]([^'"]+)['"]/g;
    for (const [, specifier] of source.matchAll(imports)) {
      if (url.href === worker.href) {
        assert.ok(specifier.startsWith('node:') || specifier === './lib/rnc-pure.js',
          `Import no permitido en el worker: ${specifier}`);
      }
      if (specifier.startsWith('.')) visit(new URL(specifier, url));
    }
  }
  visit(worker);
  assert.ok(visited.has(new URL('../src/lib/rnc-pure.js', import.meta.url).href));
});
