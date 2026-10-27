const value = (input) => input === null || input === undefined || input === '' || !Number.isFinite(Number(input)) ? null : Number(input);

export function deriveFiscalProMetrics(d = {}, extra = {}) {
  const salesTotal = value(d?.salesTotal);
  const taxesTotal = value(d?.taxes);
  const itemsSold = value(d?.itemsSold);
  const clientsCount = value(d?.clients);
  const recTotal = value(d?.receivable?.total);
  const recCurrent = value(d?.receivable?.current);
  const recOverdue = value(d?.receivable?.overdue);
  const currentDocs = value(d?.receivable?.current_n);
  const overdueDocs = value(d?.receivable?.overdue_n);
  const receivableDocs = currentDocs === null || overdueDocs === null ? null : currentDocs + overdueDocs;
  const salesMonth = value(extra?.salesMonth);
  const expensesMonth = value(extra?.expensesMonth);
  const netOperating = salesMonth === null || expensesMonth === null ? null : salesMonth - expensesMonth;
  const profitMarginPct = salesMonth > 0 && netOperating !== null ? Math.round(netOperating / salesMonth * 100) : null;
  const invoiceCount = value(d?.invoiceCount ?? d?.invoicesCount ?? extra?.invoiceCount ?? extra?.invoicesCount);
  const avgTicket = salesTotal !== null && invoiceCount > 0 ? salesTotal / invoiceCount : null;
  const collectionRate = recTotal > 0 && recCurrent !== null ? Math.min(100, Math.round(recCurrent / recTotal * 100)) : null;
  const returnsTotal = value(d?.returns ?? d?.returnsTotal ?? extra?.returns ?? extra?.returnsTotal);
  const series = Array.isArray(d?.series) ? d.series.filter((s) => value(s?.total) !== null).map((s) => ({ date: s.date, total: value(s.total) })) : [];
  const previousSeries = Array.isArray(d?.previousSeries) ? d.previousSeries.filter((s) => value(s?.total) !== null).map((s) => ({ date: s.date, total: value(s.total) })) : [];
  return { salesTotal, taxesTotal, netSales: salesTotal === null || taxesTotal === null ? null : Math.max(0, salesTotal - taxesTotal), itemsSold, clientsCount, changePct: value(d?.change), recTotal, recCurrent, recOverdue, receivableDocs, netOperating, profitMarginPct, avgTicket, collectionRate, returnsTotal, invoiceCount, series, previousSeries };
}
