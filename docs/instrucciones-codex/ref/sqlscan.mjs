import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const root = process.argv[2];
const db = new DatabaseSync(process.argv[3], { readOnly: true });
const tables = db.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%'").all().map(r=>r.name);
const tenant = new Set(tables.filter(t=>db.prepare(`pragma table_info(${t})`).all().some(c=>c.name==='company_id')));
const child = new Set(tables.filter(t=>!tenant.has(t)));
const files = [...fs.readdirSync(path.join(root,'src')).filter(f=>f.endsWith('.js')).map(f=>'src/'+f), ...fs.readdirSync(path.join(root,'src/routes')).map(f=>'src/routes/'+f)];
const out = {tenantNoFilter:[], childOnly:[]};
for (const f of files) {
  const src = fs.readFileSync(path.join(root,f),'utf8');
  const re = /(`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/g;
  let m;
  while ((m = re.exec(src))) {
    const s = m[1].slice(1,-1);
    if (!/\b(SELECT|UPDATE|DELETE\s+FROM|INSERT\s+INTO)\b/i.test(s) || s.length<15) continue;
    const line = src.slice(0,m.index).split('\n').length;
    const norm = s.replace(/\s+/g,' ');
    const isInsert = /^\s*INSERT/i.test(norm);
    const refs = [...norm.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+([a-z_]+)/gi)].map(x=>x[1].toLowerCase());
    const hitsTenant = refs.filter(r=>tenant.has(r));
    const hitsChild = refs.filter(r=>child.has(r));
    const scoped = /company_id|\bcid\b|\$\{cid\}/i.test(norm) || /\$\{[^}]*(cid|company)[^}]*\}/.test(s);
    if (hitsTenant.length && !scoped && !isInsert) out.tenantNoFilter.push({f,line,tables:[...new Set(hitsTenant)],sql:norm.slice(0,170)});
    else if (!hitsTenant.length && hitsChild.length && !isInsert && !scoped) out.childOnly.push({f,line,tables:[...new Set(hitsChild)],sql:norm.slice(0,150)});
  }
}
console.log(JSON.stringify(out));
