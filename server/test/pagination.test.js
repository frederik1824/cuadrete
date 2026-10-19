import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-pagination-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');

function makeResponse(resolve, reject, fallback = '[]') {
  const res = Object.create(app.response);
  Object.assign(res, {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    removeHeader(name) { delete this.headers[name]; },
    writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
    write() {},
    end(chunk) {
      try {
        resolve({ status: this.statusCode, headers: this.headers, data: JSON.parse(String(chunk || fallback)) });
      } catch (error) { reject(error); }
    },
  });
  return res;
}

function request(method, url, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: { authorization: `Bearer ${token}`, ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) },
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1',
    });
    app.handle(req, makeResponse(resolve, reject), reject);
  });
}

const getPage = (url, token) => request('GET', url, token);

async function register() {
  const result = await request('POST', '/auth/register', '', {
    name: 'Admin', email: 'page@test.local', password: 'Strong-secret-123', company_name: 'Paginacion', accept_terms: true, demo: true,
  });
  return result.data;
}

function seedSales(companyId, contactId, count, type = 'quote') {
  for (let i = 0; i < count; i++) {
    insert('sales_docs', {
      company_id: companyId, doc_type: type, number: `S-${String(i).padStart(4, '0')}`,
      contact_id: contactId, date: `2025-01-${String(i % 28 + 1).padStart(2, '0')}`,
      due_date: '2025-02-01', status: i % 3 ? 'open' : 'closed', subtotal: 100 + i,
      tax: 18, total: 118 + i, paid: 20,
    });
  }
}

function seedPurchases(companyId, contactId, count) {
  for (let i = 0; i < count; i++) {
    insert('purchase_docs', {
      company_id: companyId, doc_type: 'bill', number: `B-${String(i).padStart(4, '0')}`,
      ncf: `N-${i}`, contact_id: contactId, date: `2025-02-${String(i % 28 + 1).padStart(2, '0')}`,
      due_date: '2025-03-01', status: i % 3 ? 'open' : 'closed', subtotal: 50 + i,
      tax: 9, total: 59 + i, paid: 10,
    });
  }
}

function seedPayments(companyId, contactId, accountId, direction, count) {
  for (let i = 0; i < count; i++) {
    insert('payments', {
      company_id: companyId, direction, number: `P-${direction}-${String(i).padStart(3, '0')}`,
      contact_id: contactId, account_id: accountId, date: `2025-03-${String(i % 28 + 1).padStart(2, '0')}`,
      amount: 25 + i, status: 'posted', method: 'cash', kind: 'payment',
    });
  }
}

function sumRows(rows, key) { return rows.reduce((sum, row) => sum + Number(row[key] || 0), 0); }

function equalUnpagedRows(actual, expected) {
  assert.deepEqual(actual.data, expected.data);
}

test('paginación en todos los listados conserva filtros, orden y resúmenes', async (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const { token, user } = await register();
  const companyId = user.company_id;
  const summaryProduct = insert('items', {
    company_id: companyId, type: 'product', name: 'Resumen stock normal', reference: 'SUM-NORMAL',
    price: 20, cost: 5, quantity: 4, track_inventory: 1, min_quantity: 2,
  });
  insert('items', {
    company_id: companyId, type: 'product', name: 'Resumen agotado', reference: 'SUM-OUT',
    price: 15, cost: 3, quantity: 0, track_inventory: 1, min_quantity: 1,
  });
  insert('items', {
    company_id: companyId, type: 'service', name: 'Resumen servicio', reference: 'SUM-SERVICE', price: 40,
  });
  insert('items', { company_id: companyId, type: 'kit', name: 'Resumen combo', reference: 'SUM-KIT', price: 50 });
  insert('items', {
    company_id: companyId, type: 'product', name: 'Resumen variante', reference: 'SUM-VARIANT',
    parent_id: summaryProduct, price: 20, cost: 5, quantity: 2, track_inventory: 1,
  });
  const itemSummaryCases = [
    { label: 'sin filtro', query: '' },
    { label: 'tipo producto', query: '?type=product' },
    { label: 'búsqueda', query: '?q=SUM-' },
  ];
  for (const { label, query } of itemSummaryCases) {
    const itemList = await getPage(`/items${query}`, token);
    const itemSummary = await getPage(`/items/summary${query}`, token);
    assert.equal(itemSummary.status, 200, `resumen de ítems disponible: ${label}`);
    assert.equal(itemSummary.data.count, itemList.data.length);
    assert.equal(itemSummary.data.products, itemList.data.filter((row) => row.type === 'product' && !row.parent_id).length);
    assert.equal(itemSummary.data.services, itemList.data.filter((row) => row.type === 'service').length);
    assert.equal(itemSummary.data.kits, itemList.data.filter((row) => row.type === 'kit').length);
    assert.equal(itemSummary.data.inventory_value, itemList.data.reduce((sum, row) =>
      sum + (row.type === 'product' && row.track_inventory ? row.quantity * row.cost : 0), 0));
    assert.equal(itemSummary.data.low_stock, itemList.data.filter((row) => row.type === 'product' && row.track_inventory
      && row.min_quantity != null && row.quantity <= row.min_quantity).length);
    assert.equal(itemSummary.data.out_of_stock, itemList.data.filter((row) => row.type === 'product'
      && row.track_inventory && row.quantity <= 0).length);
  }
  const contactId = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 LIMIT 1', companyId).id;
  const providerId = get('SELECT id FROM contacts WHERE company_id=? AND is_provider=1 LIMIT 1', companyId)?.id || contactId;
  const accountId = get('SELECT id FROM bank_accounts WHERE company_id=? LIMIT 1', companyId).id;
  const contactName = get('SELECT name FROM contacts WHERE id=?', contactId).name;
  for (const [label, filters] of [
    ['filtro de tipo', `type=client`],
    ['filtro de búsqueda', `q=${encodeURIComponent(contactName.slice(0, 4))}`],
  ]) {
    const list = await getPage(`/contacts?${filters}`, token);
    const summary = await getPage(`/contacts/summary?${filters}`, token);
    assert.equal(summary.status, 200, `ruta de resumen disponible para ${label}`);
    assert.equal(summary.data.count, list.data.length);
    assert.equal(summary.data.clients, list.data.filter((row) => row.is_client).length);
    assert.equal(summary.data.providers, list.data.filter((row) => row.is_provider).length);
    assert.equal(summary.data.receivable, sumRows(list.data, 'receivable'));
    assert.equal(summary.data.payable, sumRows(list.data, 'payable'));
  }
  seedSales(companyId, contactId, 1000, 'quote');
  seedSales(companyId, contactId, 12, 'invoice');
  // Documentos anulados: la lista los incluye, los totales del resumen no
  insert('sales_docs', { company_id: companyId, doc_type: 'invoice', number: 'S-VOID', contact_id: contactId, date: '2025-01-05', due_date: '2025-02-01', status: 'void', subtotal: 5000, tax: 0, total: 5000, paid: 0 });
  insert('purchase_docs', { company_id: companyId, doc_type: 'bill', number: 'B-VOID', ncf: 'N-VOID', contact_id: providerId, date: '2025-02-05', due_date: '2025-03-01', status: 'void', subtotal: 5000, tax: 0, total: 5000, paid: 0 });
  seedPurchases(companyId, providerId, 30);
  seedPayments(companyId, contactId, accountId, 'in', 24);
  seedPayments(companyId, providerId, accountId, 'out', 24);
  insert('payments', {
    company_id: companyId, direction: 'in', number: 'P-in-VOID', contact_id: contactId,
    account_id: accountId, date: '2025-03-10', amount: 9000, status: 'void',
    method: 'cash', kind: 'payment',
  });
  insert('payments', {
    company_id: companyId, direction: 'out', number: 'P-out-VOID', contact_id: providerId,
    account_id: accountId, date: '2025-03-10', amount: 9000, status: 'void',
    method: 'cash', kind: 'payment',
  });

  const routeCases = [
    { name: 'ventas invoice', path: '/sales/invoice', query: '?status=open&contact_id=' + contactId + '&from=2025-01-01&to=2025-12-31&q=S-', sort: 'number', filter: 'status=open' },
    { name: 'ventas quote', path: '/sales/quote', query: '?status=open&contact_id=' + contactId + '&from=2025-01-01&to=2025-12-31&q=S-', sort: 'total', filter: 'status=open' },
    { name: 'compras bill', path: '/purchases/bill', query: '?status=open&contact_id=' + providerId + '&from=2025-02-01&to=2025-12-31&q=B-', sort: 'number', filter: 'status=open' },
    { name: 'contactos', path: '/contacts', query: `?type=client&q=${encodeURIComponent(contactName.slice(0, 4))}`, sort: 'name', filter: `type=client&q=${encodeURIComponent(contactName.slice(0, 4))}` },
    { name: 'productos', path: '/items', query: '?type=product', sort: 'name', filter: 'type=product' },
    { name: 'pagos recibidos', path: '/payments/in', query: '?from=2025-03-01&to=2025-12-31&q=P-in-', sort: 'amount', filter: 'from=2025-03-01' },
    { name: 'pagos realizados', path: '/payments/out', query: '?from=2025-03-01&to=2025-12-31&q=P-out-', sort: 'number', filter: 'from=2025-03-01' },
  ];

  const measuredStart = performance.now();
  const latencyPage = await getPage('/sales/quote?limit=25&offset=0&sort=number&dir=asc', token);
  const latency = performance.now() - measuredStart;
  assert.equal(latencyPage.status, 200);
  assert.ok(latency < 200, `latencia ${latency.toFixed(1)} ms excede 200 ms`);

  for (const route of routeCases) {
    await t.test(route.name, async () => {
      const oldRows = await getPage(route.path + route.query, token);
      const unpaged = await getPage(route.path + route.query.replace(/&q=$/, ''), token);
      assert.equal(oldRows.status, 200);
      assert.deepEqual(oldRows.data, unpaged.data);

      const expectedFiltered = await getPage(`${route.path}?${route.filter}`, token);
      const paged = await getPage(`${route.path}${route.query}&limit=4&offset=2`, token);
      assert.deepEqual(paged.data, expectedFiltered.data.slice(2, 6));
      assert.equal(paged.headers['X-Total-Count'], String(expectedFiltered.data.length));
      assert.equal(paged.headers['Access-Control-Expose-Headers'], 'X-Total-Count');

      const ascending = await getPage(`${route.path}?limit=4&sort=${route.sort}&dir=asc`, token);
      const descending = await getPage(`${route.path}?limit=4&sort=${route.sort}&dir=desc`, token);
      const sortField = route.sort;
      const ascendingValue = ascending.data[0]?.[sortField];
      const descendingValue = descending.data[0]?.[sortField];
      assert.notEqual(ascendingValue, undefined);
      assert.notEqual(descendingValue, undefined);
      if (typeof ascendingValue === 'number') assert.ok(ascendingValue <= descendingValue);
      else assert.ok(String(ascendingValue).localeCompare(String(descendingValue)) <= 0);

      // Un valor no permitido conserva el orden original.
      const invalid = await getPage(`${route.path}?limit=4&sort=invalid_column`, token);
      const defaultOrder = await getPage(`${route.path}?limit=4`, token);
      assert.deepEqual(invalid.data, defaultOrder.data);
      const injection = await getPage(`${route.path}?limit=4&sort=total%3BDROP%20TABLE%20sales_docs--`, token);
      assert.equal(injection.status, 200);
      assert.equal((await getPage('/sales/quote?limit=1', token)).status, 200);
    });
  }

  const summaryCases = [
    // Facturas (pocas filas): el listado sin paginar llega completo y se puede comparar contra el resumen
    { base: '/sales', type: 'invoice', contactId, q: 'S-', from: '2025-01-01', to: '2025-12-31' },
    { base: '/purchases', type: 'bill', contactId: providerId, q: 'B-', from: '2025-02-01', to: '2025-12-31' },
  ];
  for (const summaryCase of summaryCases) {
    for (const status of ['open', 'overdue', '']) {
      // El resumen usa los mismos filtros que la lista completa.
      const filters = new URLSearchParams({
        ...(status ? { status } : {}),
        contact_id: String(summaryCase.contactId),
        q: summaryCase.q,
        from: summaryCase.from,
        to: summaryCase.to,
      });
      const suffix = filters.toString();
      const list = await getPage(`${summaryCase.base}/${summaryCase.type}?${suffix}`, token);
      const summary = await getPage(`${summaryCase.base}/${summaryCase.type}/summary?${suffix}`, token);
      assert.equal(summary.status, 200);
      // El resumen no cuenta anulados; la lista sí los devuelve
      const counted = list.data.filter((row) => row.status !== 'void');
      assert.equal(summary.data.count, counted.length);
      assert.equal(summary.data.total, sumRows(counted, 'total'));
      assert.equal(summary.data.paid, sumRows(counted, 'paid'));
      assert.equal(summary.data.balance, sumRows(counted, 'balance'));
      if (!status) assert.ok(list.data.some((row) => row.status === 'void'), 'el caso sin filtro debe incluir un anulado en la lista');
    }
  }

  for (const direction of ['in', 'out']) {
    const filters = new URLSearchParams({
      q: `P-${direction}-`,
      from: '2025-03-01',
      to: '2025-03-31',
      account_id: String(accountId),
    });
    const list = await getPage(`/payments/${direction}?${filters}`, token);
    const summary = await getPage(`/payments/${direction}/summary?${filters}`, token);
    const activeRows = list.data.filter((row) => row.status !== 'void');

    assert.equal(summary.status, 200);
    assert.equal(summary.data.count, activeRows.length);
    assert.equal(summary.data.total, sumRows(activeRows, 'amount'));
    assert.ok(list.data.some((row) => row.status === 'void'));
  }

  // Contactos y productos SIN paginar no tienen tope: sus listados completos alimentan los selectores de los formularios
  for (let i = 0; i < 1100; i += 1) {
    insert('contacts', { company_id: companyId, name: `Cliente masivo ${i}`, is_client: 1 });
    insert('items', { company_id: companyId, name: `Producto masivo ${i}`, price: 1 });
  }
  const allContacts = await getPage('/contacts', token);
  const allItems = await getPage('/items', token);
  assert.ok(allContacts.data.length > 1100, `contactos sin paginar devolvieron ${allContacts.data.length}`);
  assert.ok(allItems.data.length > 1100, `productos sin paginar devolvieron ${allItems.data.length}`);

  console.log(`COR-11 list latency: ${latency.toFixed(2)} ms for ~1000 docs`);
});
