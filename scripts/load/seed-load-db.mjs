import { existsSync, realpathSync, openSync, closeSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { args, guardDatabase, guardEnvironment, positive } from './lib.mjs';

export async function seed(options) {
  guardEnvironment();
  const filename = path.resolve(options.db || '');
  const physicalPath = path.join(realpathSync(path.dirname(filename)), path.basename(filename));
  guardDatabase(filename, { exists: existsSync(filename), physicalPath });
  const companies = positive(options.companies, 'companies');
  const clients = positive(options.clients ?? 50, 'clients');
  const items = positive(options.items ?? 100, 'items');
  const invoices = positive(options.invoices ?? 200, 'invoices');
  if (!options.out || existsSync(options.out) || path.resolve(options.out) === filename) throw new Error('--out debe ser un archivo nuevo y distinto de --db');
  // Reserva exclusiva antes de importar el módulo que abre/migra la base.
  closeSync(openSync(filename, 'wx', 0o600));
  process.env.DB_PATH = filename;
  // El alta real conserva su flujo, pero el entorno sintético no envía correo.
  process.env.APP_ENV = 'staging';
  process.env.STAGING_MAIL_ALLOWLIST = '';
  process.env.PLATFORM_ADMIN_EMAILS = '';
  process.env.PLATFORM_SMTP_HOST = '';
  process.env.API_LIMIT_PER_MINUTE = '10000000';
  process.env.AUTH_LIMIT_PER_MINUTE = '10000000';
  process.env.BACKUP_DIR = path.join(path.dirname(filename), 'load-backups');
  const { db } = await import('../../server/src/db.js');
  try {
    const { app } = await import('../../server/src/index.js');
    function request(url, method, body, token, ip) {
      return new Promise((resolve, reject) => {
        const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
        const req = Readable.from(bytes.length ? [bytes] : []);
        Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: ip }, httpVersion: '1.1' });
        const res = Object.create(app.response);
        Object.assign(res, { statusCode: 200, headers: {}, setHeader(k,v) { this.headers[k]=v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s,h) { this.statusCode=s; Object.assign(this.headers,h||{}); }, write() {}, end(chunk) {
          try { const data = JSON.parse(String(chunk || '{}')); if (this.statusCode >= 300) reject(new Error(`${method} ${url}: ${this.statusCode} ${JSON.stringify(data)}`)); else resolve(data); } catch(e) { reject(e); }
        } });
        app.handle(req, res, e => reject(e || new Error(`Ruta no resuelta: ${url}`)));
      });
    }
    const tokens = [];
    for (let c = 0; c < companies; c++) {
      const ip = `10.${77 + Math.floor(c / 65536)}.${Math.floor(c / 256) % 256}.${c % 256}`;
      const reg = await request('/auth/register', 'POST', { name: 'Admin sintético', email: `load-${c}@example.invalid`, password: 'Load-only-secret-123!', company_name: `Carga sintética ${c}`, accept_terms: true }, null, ip);
      const call = (url, method = 'GET', body) => request(url, method, body, reg.token, ip);
      const company = { companyId: reg.user.company_id, token: reg.token, clientIds: [], itemIds: [], openInvoiceIds: [], accountIds: {} };
      for (let i = 0; i < clients; i++) company.clientIds.push((await call('/contacts', 'POST', { name: `Cliente ${i}`, email: `client-${c}-${i}@example.invalid`, is_client: 1 })).id);
      for (let i = 0; i < items; i++) {
        const item = await call('/items', 'POST', { name: `Producto ${i}`, type: 'product', price: 100, cost: 40, track_inventory: 1, allow_negative: 0 });
        await call(`/items/${item.id}/initial-stock`, 'POST', { quantity: Math.max(1000000, invoices * 3), unit_cost: 40 });
        company.itemIds.push(item.id);
      }
      const accounts = await call('/accounting/accounts');
      for (const key of ['receivable', 'sales']) {
        const account = accounts.find(a => a.system_key === key && !a.is_group);
        if (!account) throw new Error(`Falta cuenta ${key}`);
        company.accountIds[key] = account.id;
      }
      company.accountIds.bank = (await call('/bank-accounts'))[0]?.id;
      if (!company.accountIds.bank) throw new Error('Falta banco');
      for (let i = 0; i < invoices; i++) {
        const date = new Date(Date.now() - (i % 90) * 86400000).toISOString().slice(0,10);
        const doc = await call('/sales/invoice', 'POST', { contact_id: company.clientIds[i % clients], date, lines: [{ item_id: company.itemIds[i % items], description: 'Venta sintética', quantity: 1, price: 100 }] });
        company.openInvoiceIds.push(doc.id);
      }
      tokens.push(company);
    }
    writeFileSync(options.out, JSON.stringify(tokens, null, 2), { flag: 'wx', mode: 0o600 });
    return { db: filename, companies, clients: companies * clients, items: companies * items, invoices: companies * invoices, tokens: options.out };
  } finally { db.close(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { guardEnvironment(); console.log(JSON.stringify(await seed(args()))); } catch(e) { console.error(e.message); process.exitCode = 2; }
}
