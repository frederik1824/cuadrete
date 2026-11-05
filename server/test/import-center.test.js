import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { deflateRawSync } from 'node:zlib';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-import-center-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, all, db } = await import('../src/db.js');
const { readXlsx } = await import('../src/xlsx.js');
let token; let companyId;

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(files) {
  const local = []; const central = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const filename = Buffer.from(name); const raw = Buffer.from(content); const compressed = deflateRawSync(raw); const crc = crc32(raw);
    const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc, 14); header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(raw.length, 22); header.writeUInt16LE(filename.length, 26);
    local.push(header, filename, compressed);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(compressed.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(filename.length, 28); entry.writeUInt32LE(offset, 42);
    central.push(entry, filename); offset += header.length + filename.length + compressed.length;
  }
  const centralBytes = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, centralBytes, end]);
}

function fixtureXlsx() {
  return zip({
    '[Content_Types].xml': '<Types/>',
    'xl/sharedStrings.xml': '<sst><si><t>Nombre</t></si><si><t>Referencia</t></si><si><t>Precio de venta</t></si><si><t>Widget XLSX</t></si><si><t>WX-1</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><v>25</v></c></row></sheetData></worksheet>',
  });
}

async function request(url, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length), authorization: `Bearer ${token}` }, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, removeHeader(k) { delete this.headers[k]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { resolve({ status: this.statusCode, data: String(chunk || '') }); } });
    app.handle(req, res, (error) => error && reject(error));
  });
}

test('import center: XLSX, validación sin escritura, confirmación, deshacer y saldos iniciales', async (t) => {
  const bytes = fixtureXlsx();
  assert.deepEqual(readXlsx(bytes), [['Nombre', 'Referencia', 'Precio de venta'], ['Widget XLSX', 'WX-1', '25']]);
  const registered = await request('/auth/register', 'POST', { name: 'Admin', email: 'import-center@test.local', password: 'Strong-secret-123', company_name: 'Import test', accept_terms: true, demo: true });
  assert.equal(registered.status, 201);
  const registration = JSON.parse(registered.data); token = registration.token; companyId = registration.user.company_id;

  const xlsx = { kind: 'products', filename: 'mini.xlsx', xlsx: bytes.toString('base64') };
  const preview = JSON.parse((await request('/import-center/preview', 'POST', xlsx)).data);
  assert.equal(preview.valid, 1);
  assert.equal(get("SELECT COUNT(*) n FROM items WHERE company_id=? AND reference='WX-1'", companyId).n, 0);
  const applied = JSON.parse((await request('/import-center/confirm', 'POST', xlsx)).data);
  assert.equal(applied.rows_ok, 1);
  assert.equal(get("SELECT name FROM items WHERE company_id=? AND reference='WX-1'", companyId).name, 'Widget XLSX');
  assert.equal((await request(`/import-center/batches/${applied.id}/undo`, 'POST', {})).status, 200);
  assert.equal(get("SELECT COUNT(*) n FROM items WHERE company_id=? AND reference='WX-1'", companyId).n, 0);

  const csv = { kind: 'products', csv: 'Nombre;Referencia;Precio de venta\nCafé;CAF-1;10' };
  assert.equal(JSON.parse((await request('/import-center/preview', 'POST', csv)).data).valid, 1);
  const product = JSON.parse((await request('/import-center/confirm', 'POST', csv)).data);
  assert.equal(product.rows_ok, 1);

  const contactId = (await import('../src/db.js')).insert('contacts', { company_id: companyId, name: 'Cliente apertura', id_type: 'RNC', identification: '131793916', is_client: 1 });
  const contact = get('SELECT id,identification FROM contacts WHERE id=? AND company_id=?', contactId, companyId);
  const opening = { kind: 'opening_receivables', rows: [{ identification: contact.identification, date: '2026-01-01', number: 'SALDO-1', balance: 200 }] };
  const openingResult = await request('/import-center/confirm', 'POST', opening);
  assert.equal(openingResult.status, 201, openingResult.data);
  const openingId = JSON.parse(openingResult.data).opening_batch_id;
  const batch = get('SELECT * FROM opening_balance_batches WHERE company_id=? AND id=?', companyId, openingId);
  assert.equal(batch.status, 'draft');
  assert.equal(JSON.parse(batch.draft_lines_json)[0].balance, 200);
  assert.equal(get('SELECT COUNT(*) n FROM sales_docs WHERE opening_batch_id=?', openingId).n, 0);
  const repeatedOpening = await request('/import-center/confirm', 'POST', { ...opening, rows: [{ ...opening.rows[0], balance: 220 }] });
  assert.equal(repeatedOpening.status, 201);
  const repeatedId = JSON.parse(repeatedOpening.data).opening_batch_id;
  assert.equal((await request(`/import-center/batches/${JSON.parse(repeatedOpening.data).id}/undo`, 'POST', {})).status, 200);
  assert.equal(get('SELECT id FROM opening_balance_batches WHERE id=?', repeatedId), undefined);
  assert.equal((await request(`/opening-balances/batches/${openingId}/confirm`, 'POST', {})).status, 200);
  assert.equal((await request(`/import-center/batches/${JSON.parse(openingResult.data).id}/undo`, 'POST', {})).status, 409);

  const providerId = (await import('../src/db.js')).insert('contacts', { company_id: companyId, name: 'Proveedor apertura', id_type: 'RNC', identification: '101010632', is_client: 0, is_provider: 1 });
  const payable = await request('/import-center/confirm', 'POST', { kind: 'opening_payables', rows: [{ identification: '101010632', date: '2026-01-01', number: 'SALDO-CP-1', balance: 75 }] });
  assert.equal(payable.status, 201, payable.data);
  const payableId = JSON.parse(payable.data).opening_batch_id;
  assert.equal(get('SELECT COUNT(*) n FROM purchase_docs WHERE opening_batch_id=?', payableId).n, 0);
  assert.equal(JSON.parse(get('SELECT draft_lines_json FROM opening_balance_batches WHERE id=?', payableId).draft_lines_json)[0].contact_id, providerId);

  const stock = await request('/import-center/confirm', 'POST', { kind: 'stock', rows: [{ reference: 'CAF-1', warehouse: 'Principal', quantity: 4, cost: 3 }] });
  assert.equal(stock.status, 201, stock.data);
  const itemId = get("SELECT id FROM items WHERE company_id=? AND reference='CAF-1'", companyId).id;
  const defaultWarehouse = get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', companyId).id;
  assert.equal(get('SELECT quantity FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=? ORDER BY id DESC LIMIT 1', companyId, itemId, defaultWarehouse).quantity, 4);
  assert.equal((await request(`/import-center/batches/${JSON.parse(stock.data).id}/undo`, 'POST', {})).status, 200);

  const bank = await request('/import-center/confirm', 'POST', { kind: 'banks', rows: [{ name: 'Banco inicial', date: '2026-01-01', balance: 500 }] });
  assert.equal(bank.status, 201, bank.data);
  const bankAccount = get("SELECT id FROM bank_accounts WHERE company_id=? AND name='Banco inicial'", companyId);
  assert.ok(get("SELECT id FROM journal_entries WHERE company_id=? AND ref_type='bank_opening' AND ref_id=?", companyId, bankAccount.id));
  assert.equal(all('SELECT id FROM import_batches WHERE company_id=?', companyId).length, 7);
});

test('import center: un fallo durante confirmación revierte todo y aplica límites de archivo', async () => {
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  process.once('exit', cleanup);
  assert.throws(() => readXlsx(Buffer.alloc(5 * 1024 * 1024 + 1)), /5 MB/);
  db.exec(`CREATE TRIGGER fail_import_item BEFORE INSERT ON items
    WHEN NEW.reference='FAIL-ROW' BEGIN SELECT RAISE(ABORT, 'fallo de prueba'); END;`);
  const beforeItems = get('SELECT COUNT(*) n FROM items WHERE company_id=?', companyId).n;
  const beforeBatches = get('SELECT COUNT(*) n FROM import_batches WHERE company_id=?', companyId).n;
  const result = await request('/import-center/confirm', 'POST', {
    kind: 'products', rows: [
      { name: 'Se revierte', reference: 'ROLLBACK-ROW', price: '10' },
      { name: 'Falla', reference: 'FAIL-ROW', price: '20' },
    ],
  });
  assert.equal(result.status, 500);
  assert.equal(get('SELECT COUNT(*) n FROM items WHERE company_id=?', companyId).n, beforeItems);
  assert.equal(get('SELECT COUNT(*) n FROM import_batches WHERE company_id=?', companyId).n, beforeBatches);
  db.exec('DROP TRIGGER fail_import_item');
});

test('import center: acepta fechas de Excel y números con separadores de miles', async () => {
  const cases = [
    { name: 'Fecha dd/mm/aaaa', date: '15/01/2026', balance: '1.250,50', expected: { date: '2026-01-15', amount: 1250.5 } },
    { name: 'Fecha con guiones', date: '5-2-2026', balance: '1,250.50', expected: { date: '2026-02-05', amount: 1250.5 } },
    { name: 'Número de serie de Excel', date: '46023', balance: 'RD$ 2 000', expected: { date: '2026-01-01', amount: 2000 } },
  ];
  for (const item of cases) {
    const preview = await request('/import-center/preview', 'POST', { kind: 'banks', rows: [{ name: item.name, date: item.date, balance: item.balance }] });
    assert.equal(preview.status, 200, item.name);
    const body = JSON.parse(preview.data);
    assert.equal(body.invalid, 0, `${item.name}: ${JSON.stringify(body.errors)}`);
    assert.equal(body.preview[0].date, item.expected.date, item.name);
    const confirmed = await request('/import-center/confirm', 'POST', { kind: 'banks', rows: [{ name: item.name, date: item.date, balance: item.balance }] });
    assert.equal(confirmed.status, 201, item.name);
    const account = get('SELECT initial_balance FROM bank_accounts WHERE company_id=? AND name=?', companyId, item.name);
    assert.equal(account.initial_balance, item.expected.amount, item.name);
  }
  const invalid = await request('/import-center/preview', 'POST', { kind: 'banks', rows: [{ name: 'Mala', date: 'ayer', balance: 'abc' }] });
  assert.ok(JSON.parse(invalid.data).invalid === 1);
});
