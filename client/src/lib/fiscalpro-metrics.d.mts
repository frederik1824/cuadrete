export function deriveFiscalProMetrics(d?: any, extra?: any): {
  salesTotal: number | null; taxesTotal: number | null; netSales: number | null;
  itemsSold: number | null; clientsCount: number | null; changePct: number | null;
  recTotal: number | null; recCurrent: number | null; recOverdue: number | null;
  receivableDocs: number | null; netOperating: number | null; profitMarginPct: number | null;
  avgTicket: number | null; collectionRate: number | null; returnsTotal: number | null;
  invoiceCount: number | null;
  series: { date?: string; total: number }[]; previousSeries: { date?: string; total: number }[];
};
