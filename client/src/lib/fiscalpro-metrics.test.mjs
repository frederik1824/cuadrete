import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveFiscalProMetrics } from './fiscalpro-metrics.mjs';

test('empty data stays absent and has no chart series', () => {
  const result = deriveFiscalProMetrics({}, {});
  for (const [key, metric] of Object.entries(result)) {
    if (key === 'series' || key === 'previousSeries') assert.deepEqual(metric, []);
    else assert.equal(metric, null, key);
  }
  assert.equal(JSON.stringify(result).match(/8\.4|34|85|850|1571|18200/g), null);
});

test('preserves real zero values', () => {
  const result = deriveFiscalProMetrics({ salesTotal: 0, itemsSold: 0, clients: 0, taxes: 0, change: 0 }, {});
  assert.equal(result.salesTotal, 0);
  assert.equal(result.netSales, 0);
  assert.equal(result.itemsSold, 0);
  assert.equal(result.clientsCount, 0);
  assert.equal(result.changePct, 0);
});

test('derives metrics and series from supplied data only', () => {
  const result = deriveFiscalProMetrics({ salesTotal: 1200, taxes: 200, itemsSold: 3, clients: 4, change: 10, invoiceCount: 2, returns: 50, receivable: { total: 100, current: 40, overdue: 60, current_n: 2, overdue_n: 3 }, series: [{ date: '2026-10-01', total: 1200 }], previousSeries: [{ date: '2026-09-01', total: 900 }] }, { salesMonth: 1000, expensesMonth: 600 });
  assert.equal(result.netSales, 1000);
  assert.equal(result.avgTicket, 600);
  assert.equal(result.invoiceCount, 2);
  assert.equal(result.profitMarginPct, 40);
  assert.equal(result.collectionRate, 40);
  assert.equal(result.returnsTotal, 50);
  assert.equal(result.receivableDocs, 5);
  assert.deepEqual(result.series, [{ date: '2026-10-01', total: 1200 }]);
  assert.deepEqual(result.previousSeries, [{ date: '2026-09-01', total: 900 }]);
});
