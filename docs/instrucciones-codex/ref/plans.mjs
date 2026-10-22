import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const o = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const big = new Set(['sales_docs','sales_doc_lines','inventory_movements','journal_lines','journal_entries','payments','payment_allocations','bank_transactions','purchase_docs','purchase_doc_lines','contacts','items','doc_events','advance_applications']);
const rows = [];
for (const r of [...o.tenantNoFilter, ...o.childOnly]) {
  if (!/^\s*SELECT/i.test(r.sql) && !/WHERE/i.test(r.sql)) continue;
  // reconstruye SQL completo desde el archivo (el escáner solo guardó 170 caracteres): vuelve a leerlo
  rows.push(r);
}
// vuelve a extraer las sentencias completas
const full = [];
for (const f of new Set(rows.map((r) => r.f))) {
  const src = fs.readFileSync(f, 'utf8');
  const re = /(`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/g; let m;
  while ((m = re.exec(src))) { const s = m[1].slice(1, -1).replace(/\s+/g, ' ').trim(); if (/^SELECT\b/i.test(s) && !s.includes('${') && s.length > 25) full.push({ f, line: src.slice(0, m.index).split('\n').length, sql: s.replace(/\\'/g, "'") }); }
}
const seen = new Set(); const hits = [];
for (const q of full) {
  if (seen.has(q.sql)) continue; seen.add(q.sql);
  const n = (q.sql.match(/\?/g) || []).length;
  try {
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + q.sql).all(...Array(n).fill(1)).map((p) => p.detail);
    const scans = plan.filter((d) => /^SCAN /.test(d) && big.has(d.split(' ')[1]) && !/USING (COVERING )?INDEX/.test(d));
    if (scans.length) hits.push({ f: q.f, line: q.line, scans: scans.join('; '), sql: q.sql.slice(0, 120) });
  } catch { /* sentencia con parámetros especiales */ }
}
console.log('consultas SELECT analizadas:', seen.size, '| con recorrido completo de tabla grande:', hits.length);
for (const h of hits) console.log(`${h.f}:${h.line}  ${h.scans}  | ${h.sql}`);
