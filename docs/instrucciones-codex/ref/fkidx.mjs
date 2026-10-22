import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const tables = db.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%'").all().map((r) => r.name);
const out = [];
for (const t of tables) {
  const idx = db.prepare(`PRAGMA index_list(${t})`).all().map((i) => db.prepare(`PRAGMA index_info(${i.name})`).all().sort((a, b) => a.seqno - b.seqno)[0]?.name);
  const pk = db.prepare(`PRAGMA table_info(${t})`).all().filter((c) => c.pk === 1).map((c) => c.name);
  for (const fk of db.prepare(`PRAGMA foreign_key_list(${t})`).all()) {
    if (idx.includes(fk.from) || pk.includes(fk.from)) continue;
    const rows = db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
    out.push({ tabla: t, columna: fk.from, referencia: fk.table, accion_borrado: fk.on_delete, filas_en_copia: rows });
  }
}
console.log('claves foráneas sin índice que empiece por la columna:', out.length);
for (const o of out) console.log(`  ${o.tabla}.${o.columna} → ${o.referencia} (ON DELETE ${o.accion_borrado})`);
