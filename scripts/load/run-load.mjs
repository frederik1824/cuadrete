import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { args, guardHost, guardEnvironment, classifyRace, serverLockCounter, positive, stats, summary } from './lib.mjs';

try { guardEnvironment(); } catch(e) { console.error(e.message); process.exit(2); }

const scenarios = ['read-heavy','invoices','sales-inventory','payments','journal','reports','mixed','blocking'];
const pick = values => values[Math.floor(Math.random() * values.length)];
const reads = ['/reports/dashboard', '/sales/invoice?limit=20&offset=0', '/contacts?limit=20&offset=0', '/items?limit=20&offset=0'];
const light = reads.slice(1);
const reports = ['/reports/dashboard', '/reports/receivables', '/reports/dgii-607', '/accounting/trial-balance'].map(route => `${route}?from=2000-01-01&to=${new Date().toISOString().slice(0,10)}`);
try {
  const options = args();
  const base = guardHost(options.base); // Antes de cualquier fetch y de escribir archivos.
  const companies = JSON.parse(readFileSync(options.tokens, 'utf8'));
  if (!Array.isArray(companies) || !companies.length) throw new Error('No hay empresas');
  for (const c of companies) if (!Number.isInteger(c.companyId) || !c.token || !c.clientIds?.length || !c.itemIds?.length || !c.openInvoiceIds?.length || !c.accountIds?.bank || !c.accountIds?.sales || !c.accountIds?.receivable) throw new Error('Tokens incompletos; usar seed-load-db');
  const selected = options.scenario === 'all' ? scenarios : [options.scenario];
  if (selected.some(s => !scenarios.includes(s))) throw new Error('Escenario inválido');
  if (selected.includes('blocking') && companies.length < 2) throw new Error('blocking requiere dos empresas');
  const steps = (options.steps || '1,5,10,25,50').split(',').map(n => positive(n, 'steps'));
  const duration = positive(options.duration || 30, 'duration');
  if (!options.out) throw new Error('Falta --out');
  const countServerLocked = options['server-log'] ? serverLockCounter(options['server-log']) : null;
  mkdirSync(options.out, { recursive: true });
  // Evita perder los IDs de una ejecución anterior.
  const writesFile = path.join(options.out, 'writes.json');
  writeFileSync(writesFile, '[]', { flag: 'wx', mode: 0o600 });
  const writes = companies.map(c => ({ companyId: c.companyId, invoiceIds: [], paymentIds: [], entryIds: [] }));
  const saveWrites = () => writeFileSync(writesFile, JSON.stringify(writes, null, 2));
  const results = [];
  let stop = false;
  const interrupt = () => { stop = true; };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    for (const scenario of selected) {
      if (stop) break;
      const result = { scenario, startedAt: new Date().toISOString(), base, steps: [] };
      results.push(result);
      for (const concurrency of steps) {
        if (stop) break;
        const raw = [], races = [], wal = [], pending = new Set();
        const started = performance.now(), deadline = started + duration * 1000;
        const active = () => !stop && performance.now() < deadline;
        let inFlight = 0, peakInFlight = 0;
        async function request(c, route, method = 'GET', body, role = 'load') {
          const begin = performance.now();
          let status = 0, data, locked = false, error;
          inFlight++; peakInFlight = Math.max(peakInFlight, inFlight);
          try {
            const response = await fetch(`${base}/api${route}`, { method, keepalive: true, redirect: 'error', signal: AbortSignal.timeout(30000), headers: { ...(c ? { authorization: `Bearer ${c.token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
            status = response.status;
            const text = await response.text();
            locked = /SQLITE_BUSY|database is locked/i.test(text);
            try { data = JSON.parse(text); } catch { /* CSV u otra respuesta */ }
            if (status >= 200 && status < 300 && method === 'POST') {
              const key = route === '/sales/invoice' ? 'invoiceIds' : route === '/payments/in' ? 'paymentIds' : route === '/accounting/entries' ? 'entryIds' : null;
              if (key && data?.id) writes.find(w => w.companyId === c.companyId)[key].push(data.id);
            }
          } catch(e) { error = e.message; }
          finally { inFlight--; }
          const row = { atMs: begin - started, companyId: c?.companyId ?? null, role, route: `${method} ${route.replace(/\/\d+(?=\?|$)/g, '/:id')}`, status, ms: performance.now() - begin, locked, ...(error ? { error } : {}) };
          raw.push(row);
          return { status, data };
        }
        function invoice(c, inventory) {
          return { contact_id: pick(c.clientIds), lines: Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () => ({ ...(inventory ? { item_id: pick(c.itemIds) } : {}), description: 'Carga sintética', quantity: 1, price: 100 })) };
        }
        async function payment(c) {
          // Un par por operación, incluso en el escalón 1; se informa el pico real HTTP.
          const id = pick(c.openInvoiceIds);
          const before = await request(c, `/sales/invoice/${id}`);
          if (before.status !== 200 || !before.data) return;
          let doc = before.data;
          if (doc.total - doc.paid <= 0.005) {
            const created = await request(c, '/sales/invoice', 'POST', invoice(c, false));
            if (created.status !== 201) return;
            doc = created.data;
            c.openInvoiceIds.push(doc.id);
          }
          const amount = Math.round((doc.total - doc.paid) * 100) / 100;
          const body = { account_id: c.accountIds.bank, contact_id: doc.contact_id, allocations: [{ doc_id: doc.id, amount }] };
          const pair = await Promise.all([request(c, '/payments/in', 'POST', body), request(c, '/payments/in', 'POST', body)]);
          const after = await request(c, `/sales/invoice/${doc.id}`);
          races.push({ companyId: c.companyId, invoiceId: doc.id, amount, statuses: pair.map(r => r.status), outcome: classifyRace(pair, after), checkStatus: after.status, overpaid: after.data?.paid != null ? after.data.paid > after.data.total + 0.005 : null });
        }
        async function operation(kind, c, role = 'load') {
          if (kind === 'mixed') { const n = Math.random(); return operation(n < .7 ? 'read-heavy' : n < .9 ? pick(['invoices','sales-inventory','payments','journal']) : 'reports', c); }
          if (kind === 'read-heavy') return request(c, pick(role === 'innocent' ? light : reads), 'GET', undefined, role);
          if (kind === 'reports') return request(c, pick(reports), 'GET', undefined, role);
          if (kind === 'payments') return payment(c);
          if (kind === 'journal') return request(c, '/accounting/entries', 'POST', { date: new Date().toISOString().slice(0,10), description: 'Carga sintética', lines: [{ account_id: c.accountIds.receivable, debit: 100, credit: 0 }, { account_id: c.accountIds.sales, debit: 0, credit: 100 }] });
          return request(c, '/sales/invoice', 'POST', invoice(c, kind === 'sales-inventory'));
        }
        function probe() {
          if (!active()) return;
          const p = request(null, '/health', 'GET', undefined, 'health');
          pending.add(p); p.finally(() => pending.delete(p));
        }
        function sampleWal() {
          if (!options.wal) return;
          try { wal.push({ atMs: performance.now() - started, bytes: statSync(options.wal).size }); }
          catch(e) { if (e.code === 'ENOENT') wal.push({ atMs: performance.now() - started, bytes: 0 }); else wal.push({ atMs: performance.now() - started, error: e.message }); }
        }
        probe(); sampleWal();
        const healthTimer = setInterval(probe, 100), walTimer = setInterval(sampleWal, 1000);
        try {
          const workers = Array.from({ length: concurrency }, async () => {
            // Cada usuario elige una empresa. blocking fija la pesada y la inocente.
            const c = scenario === 'blocking' ? companies[0] : pick(companies);
            while (active()) await operation(scenario === 'blocking' ? 'reports' : scenario, c, scenario === 'blocking' ? 'heavy' : 'load');
          });
          if (scenario === 'blocking') workers.push((async () => { while (active()) await operation('read-heavy', companies[1], 'innocent'); })());
          await Promise.all(workers);
        } finally { clearInterval(healthTimer); clearInterval(walTimer); await Promise.all(pending); sampleWal(); saveWrites(); }
        const elapsedSeconds = (performance.now() - started) / 1000;
        const load = raw.filter(r => r.role !== 'health');
        const routes = Object.fromEntries([...new Set(load.map(r => `${r.role}: ${r.route}`))].map(route => [route, stats(load.filter(r => `${r.role}: ${r.route}` === route), elapsedSeconds)]));
        const serverLocked = countServerLocked ? countServerLocked() : null;
        const raceOutcomes = Object.fromEntries(['one', 'double', 'none-already-paid', 'none-unexpected'].map(outcome => [outcome, races.filter(r => r.outcome === outcome).length]));
        result.steps.push({ concurrency, serverLocked, raceOutcomes, extraInnocentUsers: scenario === 'blocking' ? 1 : 0, duration, elapsedSeconds, peakInFlight, routes, total: stats(load, elapsedSeconds), health: stats(raw.filter(r => r.role === 'health'), elapsedSeconds), innocent: stats(raw.filter(r => r.role === 'innocent'), elapsedSeconds), errors: { server: raw.filter(r => r.status >= 500), locked: raw.filter(r => r.locked), transport: raw.filter(r => !r.status) }, wal: { samples: wal, max: wal.length ? Math.max(...wal.map(w => w.bytes || 0)) : null, final: wal.at(-1)?.bytes ?? null }, races, raw });
        writeFileSync(path.join(options.out, `${scenario}.json`), JSON.stringify(result, null, 2));
        writeFileSync(path.join(options.out, 'RESUMEN.md'), summary(results));
        console.log(JSON.stringify({ scenario, concurrency, requests: load.length, healthP95: result.steps.at(-1).health.p95 }));
      }
    }
  } finally { saveWrites(); process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', interrupt); }
} catch(e) { console.error(e.message); process.exitCode = 2; }
