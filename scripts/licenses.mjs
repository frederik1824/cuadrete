import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projects = ['server', 'client'];
const packages = new Map();

function readPackage(file, isRoot = false) {
  if (!fs.existsSync(file)) return;
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!isRoot && json.name) packages.set(`${json.name}@${json.version || 'versión desconocida'}`, String(json.license || 'Licencia no declarada'));
  const nested = path.join(path.dirname(file), 'node_modules');
  if (!fs.existsSync(nested)) return;
  for (const entry of fs.readdirSync(nested, { withFileTypes: true })) {
    if (entry.name.startsWith('@') && entry.isDirectory()) {
      for (const scoped of fs.readdirSync(path.join(nested, entry.name), { withFileTypes: true })) {
        if (scoped.isDirectory()) readPackage(path.join(nested, entry.name, scoped.name, 'package.json'));
      }
    } else if (entry.isDirectory()) readPackage(path.join(nested, entry.name, 'package.json'));
  }
}

for (const project of projects) {
  const manifest = path.join(root, project, 'package.json');
  readPackage(manifest, true);
}

const rows = [...packages].sort(([a], [b]) => a.localeCompare(b));
const content = [
  '# Licencias de dependencias de terceros',
  '',
  'Generado con `node scripts/licenses.mjs` a partir de los manifiestos del proyecto y `node_modules` instalados.',
  'La licencia indicada es la declarada por cada paquete; consulta el paquete para su texto íntegro.',
  '',
  '| Paquete | Licencia declarada |',
  '| --- | --- |',
  ...rows.map(([name, license]) => `| ${name.replaceAll('|', '\\|')} | ${license.replaceAll('|', '\\|')} |`),
  '',
].join('\n');
fs.writeFileSync(path.join(root, 'THIRD_PARTY_LICENSES.md'), content);
console.log(`Licencias registradas: ${rows.length}`);
