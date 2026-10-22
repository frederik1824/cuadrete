const nf = new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (n: number | null | undefined, currency = 'RD$') => {
  const val = Number(n) || 0;
  if (Math.abs(val) < 0.005) return `${currency} ${nf.format(0)}`;
  if (val < 0) return `-${currency} ${nf.format(Math.abs(val))}`;
  return `${currency} ${nf.format(val)}`;
};
export const num = (n: number | null | undefined, d = 2) =>
  new Intl.NumberFormat('es-DO', { maximumFractionDigits: d }).format(Number(n) || 0);
export const today = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
export const fdate = (d?: string | null) => {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
};

export const formatRnc = (v?: string | null): string => {
  if (!v) return '';
  const s = String(v).replace(/\D/g, '');
  if (s.length === 9) return `${s[0]}-${s.slice(1, 3)}-${s.slice(3, 8)}-${s[8]}`;
  if (s.length === 11) return `${s.slice(0, 3)}-${s.slice(3, 10)}-${s[10]}`;
  return String(v);
};

/** Parsea una fecha/hora UTC de SQLite ("YYYY-MM-DD HH:MM:SS" o ISO) a objeto Date local */
export const parseUtc = (ts?: string | null): Date | null => {
  if (!ts) return null;
  if (/^\d{2}-\d{2}-\d{4}/.test(ts)) {
    const [dpart, tpart] = ts.split(' ');
    const [day, m, y] = dpart.split('-');
    const iso = `${y}-${m}-${day}T${tpart || '00:00:00'}`;
    const d = new Date(iso);
    return isNaN(d.getTime()) ? null : d;
  }
  const iso = ts.includes('T') ? ts : ts.replace(' ', 'T') + (ts.includes('Z') ? '' : 'Z');
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
};

/** Formato HH:mm en hora local */
export const hhmm = (ts?: string | null): string => {
  const d = parseUtc(ts);
  return d ? d.toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
};

/** Formato dd/mm/aaaa HH:mm en hora local */
export const fdatetime = (ts?: string | null): string => {
  const d = parseUtc(ts);
  if (!d) return '—';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const time = d.toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day}/${month}/${year} ${time}`;
};

export const monthStart = () => today().slice(0, 8) + '01';
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const DOC_LABELS: Record<string, { one: string; many: string; path: string }> = {
  invoice: { one: 'Factura de venta', many: 'Facturas de venta', path: '/ingresos/facturas' },
  quote: { one: 'Cotización', many: 'Cotizaciones', path: '/ingresos/cotizaciones' },
  order: { one: 'Orden de venta', many: 'Órdenes de venta', path: '/ingresos/ordenes' },
  credit_note: { one: 'Nota de crédito', many: 'Notas de crédito', path: '/ingresos/notas-credito' },
  sales_debit_note: { one: 'Nota de débito', many: 'Notas de débito', path: '/ingresos/notas-debito' },
  remission: { one: 'Conduce', many: 'Conduces', path: '/ingresos/conduces' },
  minor_expense: { one: 'Gasto menor', many: 'Gastos menores', path: '/gastos/gastos-menores' },
  bill: { one: 'Factura de proveedor', many: 'Facturas de proveedores', path: '/gastos/facturas' },
  purchase_order: { one: 'Orden de compra', many: 'Órdenes de compra', path: '/gastos/ordenes' },
  debit_note: { one: 'Nota débito', many: 'Notas débito', path: '/gastos/notas-debito' },
};

export const PAYMENT_METHODS: Record<string, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', check: 'Cheque', card: 'Tarjeta', other: 'Otro',
};

export const INCOME_TYPES: Record<string, string> = {
  '01': '01 - Ingresos por operaciones (no financieros)',
  '02': '02 - Ingresos financieros',
  '03': '03 - Ingresos extraordinarios',
  '04': '04 - Ingresos por arrendamientos',
  '05': '05 - Ingresos por venta de activo depreciable',
  '06': '06 - Otros ingresos',
};

/** Pares clave/valor en orden natural (01, 02 … 10, 11). Object.entries pone primero '10' y '11' porque JS ordena antes las claves que parecen enteros. */
export const orderedEntries = (o: Record<string, string>): [string, string][] => Object.entries(o).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));

export const EXPENSE_TYPES: Record<string, string> = {
  '01': '01 - Gastos de personal',
  '02': '02 - Gastos por trabajos, suministros y servicios',
  '03': '03 - Arrendamientos',
  '04': '04 - Gastos de activos fijos',
  '05': '05 - Gastos de representación',
  '06': '06 - Otras deducciones admitidas',
  '07': '07 - Gastos financieros',
  '08': '08 - Gastos extraordinarios',
  '09': '09 - Compras y gastos que forman parte del costo de venta',
  '10': '10 - Adquisiciones de activos',
  '11': '11 - Gastos de seguros',
};

export function statusInfo(status: string, dueDate?: string | null, docType?: string) {
  if (status === 'void') return { label: 'Anulada', tone: 'gray' };
  if (status === 'draft') return { label: 'Borrador', tone: 'gray' };
  if (docType === 'remission') return status === 'closed' ? { label: 'Facturado', tone: 'green' } : { label: 'Sin facturar', tone: 'amber' };
  if (docType === 'minor_expense') return { label: 'Pagado', tone: 'green' };
  if (docType === 'quote' || docType === 'order' || docType === 'purchase_order')
    return status === 'closed' ? { label: 'Facturada', tone: 'green' } : { label: 'Pendiente', tone: 'blue' };
  if (docType === 'credit_note' || docType === 'debit_note') return { label: 'Aplicada', tone: 'green' };
  if (docType === 'sales_debit_note' && status === 'closed') return { label: 'Cobrada', tone: 'green' };
  if (status === 'closed') return { label: docType === 'bill' ? 'Pagada' : 'Cobrada', tone: 'green' };
  if (dueDate && dueDate < today()) return { label: 'Vencida', tone: 'red' };
  return { label: docType === 'bill' ? 'Por pagar' : 'Por cobrar', tone: 'amber' };
}

export { invoiceReturnState } from './invoice-return-state.mjs';

export function downloadText(filename: string, content: string, type = 'text/plain') {
  const blob = new Blob([content], { type: `${type};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function toCSV(rows: Record<string, unknown>[], columns: { key: string; label: string }[]) {
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(r[c.key])).join(','))].join('\n');
}
