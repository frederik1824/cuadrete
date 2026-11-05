import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { company, hospitality, draft, openingLine, confirm, key, ok, get, all, cleanup } from './fixtures/qa-harness.js';
after(cleanup);
const parallel = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const success = r => r.status >= 200 && r.status < 300;

test('NM9 concurrencia: confirmaciones y cobros de apertura', async t => {
  const a = await company();
  await t.test('10 confirm con la misma clave: un lote, documentos y asientos únicos', async () => {
    const id = await draft(a, [openingLine(a.client), openingLine(a.client)]), h = key();
    const results = await parallel(10, () => confirm(a, id, h));
    results.forEach(r => ok(r));
    assert.equal(new Set(results.map(r => r.data.id)).size, 1);
    assert.equal(get('SELECT COUNT(*) n FROM opening_balance_batches WHERE id=? AND status=\'confirmed\'', id).n, 1);
    assert.equal(get('SELECT COUNT(*) n FROM sales_docs WHERE opening_batch_id=?', id).n, 2);
    assert.equal(get("SELECT COUNT(*) n FROM journal_entries WHERE company_id=? AND ref_type='sales' AND ref_id IN (SELECT id FROM sales_docs WHERE opening_batch_id=?)", a.cid, id).n, 2);
  });
  await t.test('5 claves distintas sobre el mismo lote: 1 confirmado y 4 conflictos', async () => {
    const id = await draft(a);
    const results = await parallel(5, () => confirm(a, id));
    assert.equal(results.filter(success).length, 1);
    assert.deepEqual(results.filter(r => !success(r)).map(r => r.status), [409,409,409,409]);
    assert.equal(get('SELECT COUNT(*) n FROM sales_docs WHERE opening_batch_id=?', id).n, 1);
  });
  // La especificación reserva referencias también en borradores no revertidos.
  await t.test('5 borradores distintos con referencia repetida: validación sin efectos', async () => {
    const lines = [openingLine(a.client)], ids = [];
    for (let i = 0; i < 5; i++) ids.push(await draft(a, lines));
    const results = await Promise.all(ids.map(id => confirm(a, id)));
    assert.deepEqual(results.map(r => r.status), [400,400,400,400,400]);
    assert.ok(results.every(r => /referencia ya existe/i.test(r.data.error)));
    assert.equal(all('SELECT id FROM sales_docs WHERE company_id=? AND source_reference=?', a.cid, lines[0].source_reference).length, 0);
  });
  await t.test('2 cobros de 70 contra saldo 100: exactamente un efecto', async () => {
    const id = await draft(a); ok(await confirm(a,id));
    const doc = get('SELECT * FROM sales_docs WHERE opening_batch_id=?', id);
    const results = await parallel(2, () => a.call('POST', '/payments/in', { contact_id: a.client, account_id: a.bank, date: '2026-02-02', amount: 70, allocations: [{ doc_id: doc.id, amount: 70 }] }, key()));
    assert.equal(results.filter(success).length, 1, JSON.stringify(results));
    assert.ok(results.filter(r => !success(r)).every(r => [400,409].includes(r.status)));
    assert.equal(get('SELECT paid FROM sales_docs WHERE id=?', doc.id).paid, 70);
    assert.equal(get('SELECT SUM(amount) n FROM payment_allocations WHERE sales_doc_id=?', doc.id).n,70);
  });
});

test('NM9 concurrencia: hostelería e inventario sin sobreventa', async t => {
  const a = await company(), h = await hospitality(a);
  const stock = () => get('SELECT quantity FROM items WHERE id=?', h.item.id).quantity;
  const docs = () => get("SELECT COUNT(*) n FROM sales_docs WHERE company_id=? AND doc_type='invoice'", a.cid).n;
  await t.test('10 send con la misma clave: un ticket, ningún movimiento', async () => {
    const o = await h.open(); await h.line(o.id); const k = key(), before = stock();
    const results = await parallel(10, () => a.call('POST', `/hospitality/orders/${o.id}/send`, {}, k));
    results.forEach(r => ok(r));
    assert.equal(new Set(results.map(r => r.data.ticket_id)).size, 1);
    assert.equal(get('SELECT COUNT(*) n FROM hosp_tickets WHERE order_id=?', o.id).n, 1);
    assert.equal(stock(), before);
  });
  await t.test('10 pay con la misma clave: una factura y un descuento', async () => {
    const o = await h.open(); await h.line(o.id);
    const p = ok(await a.call('GET', `/hospitality/orders/${o.id}/preview`)), k = key(), before = stock(), count = docs();
    const results = await parallel(10, () => a.call('POST', `/hospitality/orders/${o.id}/pay`, { payments: [{ method: 'cash', amount: p.total }] }, k));
    results.forEach(r => ok(r));
    assert.equal(new Set(results.map(r => r.data.invoice_id)).size, 1);
    assert.equal(docs(), count + 1); assert.equal(stock(), before - 1);
    assert.equal(get('SELECT COUNT(*) n FROM hosp_bills WHERE order_id=?', o.id).n, 1);
    assert.equal(get("SELECT COUNT(*) n FROM inventory_movements WHERE ref_type='sale' AND ref_id=?", results[0].data.invoice_id).n, 1);
  });
  await t.test('2 pay de la misma línea con claves distintas: un éxito', async () => {
    const o = await h.open(), cur = await h.line(o.id); await h.line(o.id);
    const lid = cur.lines[0].id, p = ok(await a.call('GET', `/hospitality/orders/${o.id}/preview?line_ids=${lid}`)), before = stock(), count = docs();
    const results = await parallel(2, () => a.call('POST', `/hospitality/orders/${o.id}/pay`, { line_ids: [lid], payments: [{ method: 'cash', amount: p.total }] }, key()));
    assert.equal(results.filter(success).length, 1, JSON.stringify(results));
    assert.ok(results.filter(r => !success(r)).every(r => [400,409].includes(r.status)));
    assert.equal(docs(), count + 1); assert.equal(stock(), before - 1);
  });
  await t.test('5 aperturas de la misma mesa: una cuenta', async () => {
    const results = await parallel(5, () => a.call('POST', '/hospitality/orders', { kind: 'restaurant', table_id: h.table.id, shift_id: h.shift.id }));
    assert.equal(results.filter(success).length, 1);
    assert.deepEqual(results.filter(r => !success(r)).map(r => r.status), [409,409,409,409]);
    assert.equal(get("SELECT COUNT(*) n FROM hosp_orders WHERE table_id=? AND status='open'", h.table.id).n, 1);
  });
  await t.test('8 ventas concurrentes, stock para 3: exactamente 3 éxitos y stock 0', async () => {
    const item = ok(await a.call('POST', '/items', { name: 'Stock limitado', type: 'product', price: 100, cost: 10, allow_negative: 0 }));
    ok(await a.call('POST', '/purchases/bill', { contact_id: a.provider, warehouse_id: a.wh, lines: [{ item_id: item.id, quantity: 3, price: 10 }] }));
    const results = await parallel(8, async () => {
      const r = await a.call('POST', '/sales/invoice', { contact_id: a.client, warehouse_id: a.wh, lines: [{ item_id: item.id, quantity: 1, price: 100 }] }, key());
      assert.ok(get('SELECT quantity FROM items WHERE id=?', item.id).quantity >= 0);
      return r;
    });
    assert.equal(results.filter(success).length, 3, JSON.stringify(results));
    assert.ok(results.filter(r => !success(r)).every(r => [400,409].includes(r.status)));
    assert.equal(get('SELECT quantity FROM items WHERE id=?', item.id).quantity, 0);
    assert.equal(get('SELECT SUM(quantity) n FROM inventory_movements WHERE item_id=?', item.id).n, 0);
  });
});
