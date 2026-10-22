import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

// La eliminación de una empresa debe borrar TODO lo suyo y nada de otras: se comparan los conteos de
// todas las tablas antes de crearla y después de purgarla. Una tabla nueva que no se limpie rompe esta prueba.
const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-purge-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { all, get, run } = await import('../src/db.js');
const { purgeCompany } = await import('../src/legal.js');

function request(method, url, token, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
      },
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      getHeader(name) { return this.headers[name]; },
      removeHeader(name) { delete this.headers[name]; },
      writeHead(status) { this.statusCode = status; },
      write() {},
      end(chunk) {
        let data;
        try { data = JSON.parse(String(chunk)); } catch { data = String(chunk); }
        resolve({ status: this.statusCode, data });
      },
    });
    app.handle(req, res, (error) => resolve({ status: 500, data: String(error) }));
  });
}

const register = async (email, name, demo) => (await request('POST', '/auth/register', '', {
  name: 'Usuario', email, password: 'clave-segura-123', company_name: name, demo, accept_terms: true,
})).data;

function tableCounts() {
  const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return Object.fromEntries(tables.map(({ name }) => [name, get(`SELECT COUNT(*) AS total FROM "${name}"`).total]));
}

test('purgar una empresa con actividad no deja filas huérfanas ni toca a otras', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  await register('b@purga.test', 'Empresa B', false);
  const before = tableCounts();

  const a = await register('a@purga.test', 'Empresa A', true);
  const cid = a.company.id;
  const token = a.token;
  const client = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', cid).id;
  const provider = get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1', cid).id;
  const item = get('SELECT id FROM items WHERE company_id=? LIMIT 1', cid).id;
  const bank = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', cid).id;
  const invoice = (await request('POST', '/sales/invoice', token, { contact_id: client, date: '2026-10-15', lines: [{ item_id: item, quantity: 2, price: 100 }] })).data;
  assert.ok(get("SELECT ip FROM audit_log WHERE company_id=? AND entity='sales_doc' AND entity_id=? AND action='created'", cid, invoice.id).ip);
  await request('POST', '/sales/credit_note', token, { contact_id: client, related_id: invoice.id, date: '2026-10-15', lines: [{ item_id: item, quantity: 1, price: 100 }] });
  const bill = (await request('POST', '/purchases/bill', token, { contact_id: provider, date: '2026-10-15', lines: [{ item_id: item, quantity: 1, price: 80 }] })).data;
  await request('POST', '/payments/in', token, { contact_id: client, account_id: bank, allocations: [{ doc_id: invoice.id, amount: 50 }] });
  await request('POST', '/payments/in', token, { advance: true, contact_id: client, account_id: bank, amount: 60 });
  await request('POST', '/payments/out', token, { contact_id: provider, account_id: bank, allocations: [{ doc_id: bill.id, amount: 40 }] });
  await request('POST', '/support/tickets', token, { subject: 'Hola', message: 'Prueba' });

  const during = tableCounts();
  for (const table of ['sales_docs', 'purchase_docs', 'payments', 'payment_allocations', 'journal_entries', 'support_tickets']) {
    assert.ok(during[table] > before[table], `la empresa A generó datos en ${table}`);
  }

  run("UPDATE subscriptions SET status='canceled', deletion_due_at='2020-01-01T00:00:00.000Z' WHERE company_id=?", cid);
  purgeCompany(cid, null, 'manual');

  const after = tableCounts();
  const differences = Object.keys(before).filter((table) => before[table] !== after[table] && table !== 'platform_audit');
  assert.deepEqual(differences, [], `tablas con filas que sobrevivieron a la purga: ${differences.join(', ')}`);
  assert.equal(after.platform_audit, before.platform_audit + 2, 'la bitácora conserva la purga de audit_log y la purga de empresa');
  assert.equal(get("SELECT COUNT(*) n FROM platform_audit WHERE action='company.audit_log_purged'").n, 1);
  assert.equal(get('SELECT id FROM companies WHERE id=?', cid), undefined);
});
