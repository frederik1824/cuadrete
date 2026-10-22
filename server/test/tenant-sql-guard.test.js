import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

// Para clasificar una consulta nueva, revisa el handler y las validaciones previas: usa una de
// las cuatro categorías justificadas (helper con id validado, padre comprobado, plataforma/seguridad,
// migración de arranque); si no puedes demostrarlo leyendo el código, deja «pendiente de clasificar».
const testDir = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.resolve(testDir, '../src');
const tempDir = mkdtempSync(path.join(tmpdir(), 'tenant-sql-guard-'));
process.env.DB_PATH = path.join(tempDir, 'schema.db');
const { all, db } = await import('../src/db.js');
const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((row) => row.name);
const tenantTables = new Set(tables.filter((table) => all(`PRAGMA table_info("${table}")`).some((column) => column.name === 'company_id')));

function sourceFiles(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(prefix, entry.name);
    if (entry.isDirectory()) return sourceFiles(path.join(dir, entry.name), rel);
    return entry.isFile() && entry.name.endsWith('.js') ? [rel] : [];
  });
}
function scanTenantSql() {
  const found = new Map();
  const literal = /(`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/g;
  for (const file of sourceFiles(sourceDir)) {
    const src = fs.readFileSync(path.join(sourceDir, file), 'utf8');
    let match;
    while ((match = literal.exec(src))) {
      const sql = match[1].slice(1, -1).replace(/\s+/g, ' ').trim();
      if (sql.length < 15 || !/\b(SELECT|UPDATE|DELETE\s+FROM)\b/i.test(sql) || /^\s*INSERT\b/i.test(sql)) continue;
      const refs = [...sql.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+([a-z_]+)/gi)].map((part) => part[1].toLowerCase());
      if (!refs.some((table) => tenantTables.has(table))) continue;
      if (/company_id|\bcid\b|\$\{[^}]*(?:cid|company)[^}]*\}/i.test(sql)) continue;
      const key = `${file}\n${sql}`;
      found.set(key, { file, sql });
    }
  }
  return found;
}

test('toda consulta SQL de empresa sin filtro está revisada y en la allowlist estable', (t) => {
  t.after(() => { db.close(); rmSync(tempDir, { recursive: true, force: true }); });
  const actual = scanTenantSql();
  const allowlist = JSON.parse(fs.readFileSync(path.join(testDir, 'tenant-sql-allowlist.json'), 'utf8'));
  const byKey = new Map(allowlist.map((entry) => [`${entry.file}\n${entry.sql}`, entry]));
  const missing = [...actual.keys()].filter((key) => !byKey.has(key));
  const stale = [...byKey.keys()].filter((key) => !actual.has(key));
  assert.deepEqual(missing.map((key) => actual.get(key)), [], `SQL sin revisar (tras revisarla, añade archivo + SQL normalizado):\n${missing.join('\n')}`);
  assert.deepEqual(stale, [], `entradas obsoletas de allowlist:\n${stale.join('\n')}`);
  assert.ok(allowlist.every((entry) => ['ayudante interno con id ya validado', 'consulta hija tras comprobar el padre', 'plataforma/seguridad', 'migración de arranque', 'pendiente de clasificar', 'auditoría'].includes(entry.reason)));
});
