export type DocKind = 'sales' | 'purchases';
export const SALES_TYPES = ['invoice', 'quote', 'order', 'credit_note', 'sales_debit_note', 'remission'];

export const kindOf = (type: string): DocKind => (SALES_TYPES.includes(type) ? 'sales' : 'purchases');
export const apiBase = (type: string) => `/${kindOf(type)}/${type}`;

/** Tipos de documento por ruta. */
export const ROUTES: { path: string; type: string }[] = [
  { path: 'ingresos/facturas', type: 'invoice' },
  { path: 'ingresos/cotizaciones', type: 'quote' },
  { path: 'ingresos/ordenes', type: 'order' },
  { path: 'ingresos/notas-credito', type: 'credit_note' },
  { path: 'ingresos/notas-debito', type: 'sales_debit_note' },
  { path: 'ingresos/conduces', type: 'remission' },
  { path: 'gastos/gastos-menores', type: 'minor_expense' },
  { path: 'gastos/facturas', type: 'bill' },
  { path: 'gastos/ordenes', type: 'purchase_order' },
  { path: 'gastos/notas-debito', type: 'debit_note' },
];

export type Line = {
  key: number;
  item_id?: number | null;
  category_id?: number | null;
  project_line_key?: string | null; // NM5: partida del proyecto (solo compras)
  in_purchase_unit?: boolean; // NM8: comprar en la unidad de compra del artículo (botella → ml)
  description: string;
  quantity: number;
  price: number;
  discount_pct: number;
  tax_id?: number | null;
  tax_ids?: number[];
  remission_line_id?: number | null;
};

let k = 1;
export const newLine = (o: Partial<Line> = {}): Line => {
  const l: Line = { key: k++, description: '', quantity: 1, price: 0, discount_pct: 0, item_id: null, category_id: null, tax_id: null, tax_ids: [], ...o };
  if (!l.tax_ids?.length && l.tax_id) l.tax_ids = [l.tax_id];
  return l;
};

/** Ids de impuestos de una línea guardada (JSON `taxes`) o de un ítem (`tax_ids`). */
export function taxIdsOf(src: any): number[] {
  for (const k of ['taxes', 'tax_ids']) {
    if (src?.[k]) {
      try {
        const v = typeof src[k] === 'string' ? JSON.parse(src[k]) : src[k];
        if (Array.isArray(v) && v.length) return v.map((x: any) => Number(typeof x === 'object' ? x.tax_id : x));
      } catch { /* formato inválido */ }
    }
  }
  return src?.tax_id ? [src.tax_id] : [];
}

export function calcTotals(lines: Line[], taxes: { id: number; percentage: number; name: string; type: string }[]) {
  let subtotal = 0, discount = 0, tax = 0, itbis = 0;
  const byTax: Record<string, number> = {};
  for (const l of lines) {
    const gross = Math.round(l.quantity * l.price * 100) / 100;
    const d = Math.round(gross * (l.discount_pct || 0)) / 100;
    for (const id of l.tax_ids?.length ? l.tax_ids : l.tax_id ? [l.tax_id] : []) {
      const tx = taxes.find((x) => x.id === id);
      if (!tx || !tx.percentage) continue;
      const t = Math.round((gross - d) * tx.percentage) / 100;
      tax += t;
      if (tx.type === 'ITBIS') itbis += t;
      byTax[tx.name] = (byTax[tx.name] || 0) + t;
    }
    subtotal += gross; discount += d;
  }
  return { subtotal, discount, tax, itbis, byTax, total: subtotal - discount + tax };
}
