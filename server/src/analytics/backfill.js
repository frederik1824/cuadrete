import { all, get, run, tx } from '../db.js';
import { recordActivity, isConfigured } from './events.js';
import { EVENT_TYPES } from './constants.js';

const SOURCE_TYPES = [
  ['sales_docs','invoice','sales',EVENT_TYPES.FIRST_SALE], ['payments',null,'payments',EVENT_TYPES.FIRST_PAYMENT],
  ['purchase_docs',['bill','minor_expense'],'purchases',EVENT_TYPES.FIRST_PURCHASE], ['inventory_movements',null,'inventory',EVENT_TYPES.FIRST_INVENTORY],
];

function earliest(sql, ...params) { return get(sql, ...params)?.at || null; }
function typeFilter(types, hasDocType) {
  if (!types || !hasDocType) return { clause: '', params: [] };
  const values = Array.isArray(types) ? types : [types];
  return { clause: ` AND doc_type IN (${values.map(() => '?').join(',')})`, params: values };
}
export function backfillCompany(cid) {
  const instrumentedSince = get("SELECT value FROM analytics_meta WHERE key='instrumented_since'")?.value || '9999-12-31';
  const company = get('SELECT id,created_at,name,trade_name,rnc FROM companies WHERE id=?', cid);
  if (!company) return { events:0, days:0 };
  let events = 0;
  const add = (type, at, key, module=null) => { if (at && recordActivity(cid,type,{module,dedupeKey:key,occurredAt:at})) events += 1; };
  add(EVENT_TYPES.REGISTERED, company.created_at, 'milestone:registered');
  const configured = isConfigured(cid);
  let configuredAt = null;
  if (configured) {
    const evidence = [
      earliest('SELECT MIN(created_at) at FROM items WHERE company_id=?',cid),
      earliest(`SELECT MIN(c.created_at) at FROM contacts c WHERE c.company_id=? AND c.is_client=1
        AND c.system_key IS NULL AND c.name<>'Consumidor final'
        AND NOT EXISTS (SELECT 1 FROM pos_registers r WHERE r.company_id=c.company_id AND r.default_contact_id=c.id)`,cid),
    ].filter(Boolean).sort();
    // The RNC has no creation timestamp. The earliest own catalog record is the available approximation.
    configuredAt = evidence[0] || null;
    add(EVENT_TYPES.CONFIGURED, configuredAt, 'milestone:configured');
  }
  const firsts = {};
  const latestSignificant = [];
  for (const [table, docType, module, event] of SOURCE_TYPES) {
    const exists = get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", table);
    if (!exists) continue;
    const hasDocType = all(`PRAGMA table_info(${table})`).some((c) => c.name === 'doc_type');
    const filter = typeFilter(docType, hasDocType);
    const sql = `SELECT MIN(created_at) at FROM ${table} WHERE company_id=?${filter.clause}`;
    const at = earliest(sql, cid, ...filter.params);
    const latestAt = get(`SELECT MAX(created_at) at FROM ${table} WHERE company_id=?${filter.clause}`,cid,...filter.params)?.at;
    if (latestAt) latestSignificant.push(latestAt);
    firsts[event] = at;
    add(event, at, `milestone:${event}`, module);
  }
  const firstPos = earliest("SELECT MIN(created_at) at FROM sales_docs WHERE company_id=? AND shift_id IS NOT NULL",cid);
  const lastPos = get("SELECT MAX(created_at) at FROM sales_docs WHERE company_id=? AND shift_id IS NOT NULL",cid)?.at;
  if(lastPos) latestSignificant.push(lastPos);
  firsts[EVENT_TYPES.FIRST_POS_SALE]=firstPos;
  add(EVENT_TYPES.FIRST_POS_SALE,firstPos,`milestone:${EVENT_TYPES.FIRST_POS_SALE}`,'pos');
  const significant = Object.entries(firsts).filter(([,v])=>v).map(([,v])=>v).sort();
  const first = significant[0] || null, last = latestSignificant.sort().at(-1) || null;
  const rows = all(`SELECT day,ops_count,significant_ops,modules_mask FROM company_activity_daily WHERE company_id=?`,cid);
  // Rebuild historical daily activity idempotently from available creation dates; preserve runtime touches.
  const sources = [];
  for (const [table, docType] of SOURCE_TYPES) {
    if (!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",table)) continue;
    const hasDocType = all(`PRAGMA table_info(${table})`).some(c=>c.name==='doc_type');
    const filt = typeFilter(docType, hasDocType);
    const own = table === 'inventory_movements' ? " AND ref_type IN ('adjustment','transfer')" :
      table === 'sales_docs' ? ' AND shift_id IS NULL' : table === 'payments' ? ' AND shift_id IS NULL' : '';
    sources.push(...all(`SELECT date(created_at,'-4 hours') day, COUNT(*) n FROM ${table} WHERE company_id=?${filt.clause}${own} AND created_at IS NOT NULL GROUP BY date(created_at,'-4 hours')`,cid,...filt.params).map(r=>({...r,significant:1,module:table})));
  }
  const posDays=all("SELECT date(created_at,'-4 hours') day,COUNT(*) n FROM sales_docs WHERE company_id=? AND shift_id IS NOT NULL GROUP BY date(created_at,'-4 hours')",cid);
  sources.push(...posDays.map(r=>({...r,significant:1,module:'pos_docs'})));
  const daily = new Map();
  // Los días desde instrumented_since pertenecen a la instrumentación en vivo; el backfill solo reconstruye historia anterior.
  for(const r of sources) { if (r.day >= instrumentedSince) continue; const x=daily.get(r.day)||{ops:0,sig:0,mask:0}; x.ops+=Number(r.n); x.sig+=Number(r.n); x.mask|=({sales_docs:1,payments:2,purchase_docs:4,inventory_movements:8,pos_docs:16}[r.module]||0); daily.set(r.day,x); }
  for(const r of rows) { if (r.day >= instrumentedSince) continue; const x=daily.get(r.day)||{ops:0,sig:0,mask:0}; x.ops=Math.max(x.ops,Number(r.ops_count)); x.sig=Math.max(x.sig,Number(r.significant_ops)); x.mask|=Number(r.modules_mask); daily.set(r.day,x); }
  tx(()=>{
    for(const [day,v] of daily) run(`INSERT INTO company_activity_daily(company_id,day,ops_count,significant_ops,modules_mask) VALUES(?,?,?,?,?) ON CONFLICT(company_id,day) DO UPDATE SET ops_count=MAX(ops_count,excluded.ops_count), significant_ops=MAX(significant_ops,excluded.significant_ops), modules_mask=modules_mask | excluded.modules_mask`,cid,day,v.ops,v.sig,v.mask);
    run(`INSERT INTO company_health(company_id,lifecycle_stage,activity_state,registered_at,configured_at,activated_at,first_significant_at,last_significant_at,last_user_login_at,computed_at)
      VALUES(?, ?, 'active', ?, ?, ?, ?, ?, NULL, ?) ON CONFLICT(company_id) DO UPDATE SET registered_at=excluded.registered_at, configured_at=COALESCE(company_health.configured_at,excluded.configured_at), activated_at=COALESCE(company_health.activated_at,excluded.activated_at),first_significant_at=COALESCE(company_health.first_significant_at,excluded.first_significant_at),last_significant_at=MAX(company_health.last_significant_at,excluded.last_significant_at),computed_at=excluded.computed_at`,cid, last?'activated':configured?'configured':'registered', company.created_at,configuredAt,first,first,last,new Date().toISOString());
  });
  return { events, days:daily.size };
}
export function backfillAll() {
  const companies=all('SELECT id FROM companies ORDER BY id'); let events=0,days=0;
  for(const c of companies){const result=backfillCompany(c.id);events+=result.events;days+=result.days;}
  run("INSERT INTO platform_settings(key,value) VALUES('analytics_last_backfill_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",new Date().toISOString());
  return { companies:companies.length,events,days };
}
