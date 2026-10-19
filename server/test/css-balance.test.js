import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'src');

// Quita comentarios y cadenas para no contar llaves que no son de CSS
function stripNonCode(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
}

test('los archivos CSS del cliente tienen las llaves balanceadas', () => {
  const files = readdirSync(srcDir).filter((name) => name.endsWith('.css'));
  assert.ok(files.length > 0, 'debe haber archivos CSS en client/src');
  for (const file of files) {
    const css = stripNonCode(readFileSync(path.join(srcDir, file), 'utf8'));
    let depth = 0;
    let line = 1;
    for (const ch of css) {
      if (ch === '\n') line += 1;
      if (ch === '{') depth += 1;
      if (ch === '}') depth -= 1;
      assert.ok(depth >= 0, `${file}: llave de cierre sobrante cerca de la línea ${line}`);
    }
    assert.equal(depth, 0, `${file}: queda ${depth} llave(s) sin cerrar (una regla sin cerrar anida todas las siguientes)`);
  }
});
