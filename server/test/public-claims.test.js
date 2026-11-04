import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Guardia de contenido público: evita que reaparezcan reseñas inventadas, comparaciones con competidores por nombre,
// símbolos de marca registrada y afirmaciones regulatorias no demostradas. No es asesoría legal.
const root = path.resolve(import.meta.dirname, '..', '..');
const scanDirs = ['client/src', 'server/src'];
const scanFiles = ['client/index.html'];
const exts = new Set(['.ts', '.tsx', '.js', '.css', '.html']);

const RULES = [
  [/testimonial|testimonios/i, 'reseñas o testimonios (deben ser reales, verificables y autorizados)'],
  [/\b(alegra|quickbooks|siigo|zoho books|contpaqi)\b/i, 'nombre de competidor'],
  [/[®™]/, 'símbolo de marca registrada o comercial'],
  [/oficial\s+DGII|NCF\s+oficial|homologad[oa]|certificad[oa]\s+por\s+(la\s+)?DGII|aprobad[oa]\s+por\s+(la\s+)?DGII/i, 'afirmación de certificación o aval de la DGII'],
  [/100\s?%\s*(listo|seguro|dominicana|garantizad)/i, 'superlativo no verificable'],
  [/\b(el\s+mejor\s+erp|n[úu]mero\s+uno|#1\s+en)\b/i, 'superlativo comparativo'],
  [/inspirad[oa]\s+en\s+\w+/i, 'referencia a imitación de un tercero'],
];
const STATIC_REVIEW_ARRAY = /\[[\s\S]{0,3000}?\]/g;

function* files(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(p);
    else if (exts.has(path.extname(entry.name))) yield p;
  }
}

test('el contenido público no incluye reseñas, competidores, marcas ni avales no demostrados', () => {
  const found = [];
  const list = [...scanDirs.flatMap((d) => [...files(path.join(root, d))]), ...scanFiles.map((f) => path.join(root, f))];
  for (const file of list) {
    const source = fs.readFileSync(file, 'utf8');
    const staticArrays = source.matchAll(STATIC_REVIEW_ARRAY);
    for (const [array] of staticArrays) {
      if (/\{[^{}]{0,1000}\b(?:quote|rating|initials)\s*:[^{}]{0,1000}\b(?:quote|rating|initials)\s*:/i.test(array)) {
        found.push(`${path.relative(root, file)} → reseñas estáticas con citas`);
      }
    }
    const lines = source.split('\n');
    lines.forEach((line, i) => {
      // Única excepción: el asistente de migración nombra al sistema de origen para explicar de dónde exportar (uso referencial).
      const isMigrationTool = file.endsWith('pages/ImportCenter.tsx') || file.endsWith('routes/import-center.js');
      for (const [re, why] of RULES) {
        if (isMigrationTool && why === 'nombre de competidor' && /\balegra\b/i.test(line) && !/quickbooks|siigo|zoho|contpaqi/i.test(line)) continue;
        if (re.test(line)) found.push(`${path.relative(root, file)}:${i + 1} → ${why}: ${line.trim().slice(0, 90)}`);
      }
    });
  }
  assert.deepEqual(found, [], `Se encontró contenido de riesgo:\n${found.join('\n')}`);
});
